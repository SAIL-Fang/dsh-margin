import { MAX_SELECTED_TEXT } from '../shared/constants.js';
import { buildTextAnchor } from '../shared/text-anchor.js';
import { formatSideChatSnippetPrompt } from '../shared/review-formatter.js';
import { resolveActiveLocaleCode } from './api-client.js';
import { findRangeForAnnotation } from './highlight-manager.js';
import { createSessionFindBar } from './find-bar.js';

function isInlineProseButton(buttonEl) {
  if (!buttonEl || typeof buttonEl.closest !== 'function') return false;
  if (buttonEl.closest('[data-dsh-side-ui], [data-text-interaction-surface], [data-text-interaction-exclude], [data-composer-seat], [data-sidebar-list-area], [data-changed-files], [data-presented-file], nav')) {
    return false;
  }
  // DSH renders clickable inline-code file mentions as <code><button>...</button></code>.
  if (buttonEl.parentElement?.tagName === 'CODE') {
    return true;
  }
  // DSH renders Markdown file links (`[file.js](</abs/path>)`) as inline <button> inside prose blocks.
  const inMessageProse = Boolean(
    buttonEl.closest('[data-text-interaction-source], [data-message-bubble], [data-sidebar-chat]')
    && buttonEl.closest('p, li, blockquote, td, th, dd, dt, h1, h2, h3, h4, h5, h6'),
  );
  return inMessageProse;
}

function isExcludedElement(node) {
  const el = node && node.nodeType === 1 ? node : node?.parentElement;
  if (!el || typeof el.closest !== 'function') return true;
  if (el.closest('[data-dsh-side-ui], [data-text-interaction-surface], [data-text-interaction-exclude], input, textarea, [contenteditable="true"], select')) {
    return true;
  }
  const btn = el.closest('button');
  if (btn && !isInlineProseButton(btn)) {
    return true;
  }
  return false;
}

function resolveElementFromBoundary(container, offset, isEnd) {
  if (!container) return null;
  if (container.nodeType === 1) {
    const children = container.childNodes;
    if (children && children.length > 0) {
      const idx = isEnd ? offset - 1 : offset;
      if (idx >= 0 && idx < children.length) {
        const child = children[idx];
        if (child) {
          if (child.nodeType === 1 && typeof child.closest === 'function') return child;
          if (child.parentElement) return child.parentElement;
        }
      }
    }
    return container;
  }
  return container.parentElement || null;
}

/**
 * Triple-click (paragraph/line) selection on the last block of a message often places
 * `range.endContainer` at offset 0 of the following sibling (e.g. a message action `<button>`
 * or another turn container). Clamp the range back to the text source when only whitespace
 * lies beyond the source end.
 */
export function normalizeSelectionRange(rawRange) {
  if (!rawRange) return null;
  const startEl = resolveElementFromBoundary(rawRange.startContainer, rawRange.startOffset, false);
  const source = startEl?.closest?.('[data-text-interaction-source], [data-message-bubble], pre, article') || null;
  if (source && typeof source.contains === 'function' && !source.contains(rawRange.endContainer)) {
    try {
      const tail = rawRange.cloneRange();
      tail.setStart(source, source.childNodes.length);
      if (tail.toString().trim() === '') {
        const clamped = rawRange.cloneRange();
        clamped.setEnd(source, source.childNodes.length);
        if (!clamped.collapsed) return clamped;
      }
    } catch {
      // Keep rawRange if browser range clamping fails.
    }
  }
  return rawRange;
}

export function isSelectionRangeExcluded(range) {
  if (!range) return true;
  const startEl = resolveElementFromBoundary(range.startContainer, range.startOffset, false);
  if (isExcludedElement(startEl || range.startContainer)) {
    return true;
  }
  // When endOffset === 0, the selection ends strictly BEFORE endContainer (nothing inside
  // endContainer is selected — common on triple-click when Chromium anchors the end at the
  // next element such as an action bar <button>). Never exclude based on an unselected endContainer.
  if (range.endOffset === 0) {
    return false;
  }
  const endEl = resolveElementFromBoundary(range.endContainer, range.endOffset, true);
  return isExcludedElement(endEl || range.endContainer);
}

function extractSourceLabel(commonEl, sourceKind, localeLang) {
  const isZh = localeLang === 'zh';
  const parts = [];
  if (sourceKind === 'code') {
    const codeEl = commonEl?.closest('pre')?.querySelector('code') || commonEl?.closest('code');
    const langMatch = codeEl?.className?.match(/language-([a-zA-Z0-9_+-]+)/);
    const lang = langMatch ? langMatch[1] : '';
    parts.push(isZh ? (lang ? `代码块 (${lang})` : '代码块') : (lang ? `Code (${lang})` : 'Code block'));
  } else if (sourceKind === 'sidebar') {
    parts.push(isZh ? '侧边栏内容' : 'Sidebar content');
  } else if (commonEl?.closest('[data-message-bubble]')) {
    parts.push(isZh ? '用户消息' : 'User message');
  } else {
    parts.push(isZh ? '助手回复' : 'Assistant reply');
  }

  // Try to capture nearest preceding heading inside the same message/article.
  const scopeRoot = commonEl?.closest('[data-text-interaction-source], article, [data-sidebar-chat]');
  if (scopeRoot && commonEl) {
    const headings = [...scopeRoot.querySelectorAll('h1, h2, h3, h4')];
    let nearest = '';
    for (const hEl of headings) {
      if (hEl.compareDocumentPosition(commonEl) & Node.DOCUMENT_POSITION_FOLLOWING) {
        nearest = (hEl.textContent || '').replace(/\s+/g, ' ').trim();
      }
    }
    if (nearest) parts.push(nearest.slice(0, 48));
  }
  return parts.join(' · ').slice(0, 120);
}

function computeRangeAnchor(container, range, fallbackText, sourceKind, label = '') {
  if (!container || !range) {
    return { exact: fallbackText, prefix: '', suffix: '', sourceKind, label };
  }
  try {
    const preRange = container.ownerDocument.createRange();
    preRange.selectNodeContents(container);
    preRange.setEnd(range.startContainer, range.startOffset);
    const startOffset = preRange.toString().length;

    const fullText = container.textContent || '';
    const rangeText = range.toString();
    const endOffset = Math.min(fullText.length, startOffset + rangeText.length);
    if (endOffset > startOffset) {
      return buildTextAnchor(fullText, startOffset, endOffset, { sourceKind, label });
    }
  } catch {
    // Fall back to plain exact anchor below.
  }
  return { exact: fallbackText, prefix: '', suffix: '', sourceKind, label };
}

function captureCurrentSelection() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().replace(/\r\n/g, '\n').trim();
  if (!text) return null;

  const range = normalizeSelectionRange(sel.getRangeAt(0));
  if (isSelectionRangeExcluded(range)) {
    return null;
  }

  const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  const firstRect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
  const lastRect = rects.length > 0 ? rects[rects.length - 1] : firstRect;
  const boundsRect = range.getBoundingClientRect();
  const anchorRect = firstRect && (firstRect.width > 0 || firstRect.height > 0) ? firstRect : boundsRect;
  if (!anchorRect || (anchorRect.width === 0 && anchorRect.height === 0)) return null;

  const startEl = resolveElementFromBoundary(range.startContainer, range.startOffset, false);
  const rawCommonEl = range.commonAncestorContainer.nodeType === 1
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentElement;
  const commonEl = startEl || rawCommonEl;

  const sideChatRoot = commonEl?.closest('[data-dsh-side-session-id]');
  const sideSessionId = sideChatRoot?.getAttribute('data-dsh-side-session-id') || null;
  const inSidebar = Boolean(
    sideChatRoot
    || commonEl?.closest('[data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel]'),
  );
  const inCode = Boolean(commonEl?.closest('pre, code'));
  const sourceKind = inSidebar ? 'sidebar' : (inCode ? 'code' : 'chat');

  const container = commonEl?.closest('[data-text-interaction-source], [data-sidebar-chat], [data-conversation-scroll], article, pre, main') || commonEl;
  const clippedText = text.slice(0, MAX_SELECTED_TEXT);
  const docLang = String(document?.documentElement?.lang || 'zh').toLowerCase().startsWith('en') ? 'en' : 'zh';
  const sourceLabel = extractSourceLabel(commonEl, sourceKind, docLang);
  const anchor = computeRangeAnchor(container, range, clippedText, sourceKind, sourceLabel);

  return {
    text: clippedText,
    anchor,
    sourceKind,
    sideSessionId,
    rect: {
      left: anchorRect.left,
      top: anchorRect.top,
      right: anchorRect.right,
      bottom: lastRect ? lastRect.bottom : anchorRect.bottom,
      width: anchorRect.width,
      height: anchorRect.height,
    },
  };
}

function placeFloatingBox(anchorRect, boxWidth, boxHeight, options = {}) {
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const pad = 12;
  const gap = 10;
  const preferAbove = options.preferAbove !== false;

  const centerLeft = (anchorRect.left + anchorRect.right - boxWidth) / 2;
  const desiredLeft = options.alignLeft ? anchorRect.left : centerLeft;
  const left = Math.max(pad, Math.min(desiredLeft, vw - boxWidth - pad));

  const aboveTop = anchorRect.top - boxHeight - gap;
  const belowTop = anchorRect.bottom + gap;
  let top;
  if (preferAbove) {
    top = aboveTop >= pad
      ? aboveTop
      : (belowTop + boxHeight <= vh - pad ? belowTop : Math.max(pad, vh - boxHeight - pad));
  } else {
    top = belowTop + boxHeight <= vh - pad
      ? belowTop
      : (aboveTop >= pad ? aboveTop : Math.max(pad, vh - boxHeight - pad));
  }

  return { left, top };
}

function computeVisiblePins(annotations, options = {}) {
  const pins = [];
  if (!Array.isArray(annotations) || annotations.length === 0 || typeof document === 'undefined') return pins;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const { sessionId = null, scopeRoot = null, strictScope = false } = options;

  for (let i = 0; i < annotations.length; i += 1) {
    const item = annotations[i];
    const range = findRangeForAnnotation(item, scopeRoot ? { scopeRoot, strictScope } : {});
    if (!range) continue;
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
    const targetRect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
    if (!targetRect || (targetRect.width === 0 && targetRect.height === 0)) continue;

    const el = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
    const clipContainer = el?.closest('[data-conversation-scroll]') || scopeRoot;
    if (clipContainer) {
      const sRect = clipContainer.getBoundingClientRect();
      const composer = typeof clipContainer.querySelector === 'function'
        ? clipContainer.querySelector('[data-composer-seat]')
        : null;
      const bottomLimit = composer ? Math.min(sRect.bottom, composer.getBoundingClientRect().top) : sRect.bottom;
      if (targetRect.bottom < sRect.top + 8 || targetRect.top > bottomLimit - 8) continue;
      if (targetRect.right < sRect.left || targetRect.left > sRect.right) continue;
    } else if (targetRect.bottom < 0 || targetRect.top > vh || targetRect.right < 0 || targetRect.left > vw) {
      continue;
    }

    pins.push({
      id: item.id,
      sessionId: sessionId || item.sessionId || null,
      index: i + 1,
      item,
      left: Math.max(12, Math.min(targetRect.right, vw - 36)),
      top: Math.max(36, Math.min(targetRect.top, vh - 20)),
    });
  }
  return pins;
}

function focusComposerForSession(targetSideSessionId) {
  if (typeof document === 'undefined') return false;
  let editable = null;
  if (targetSideSessionId) {
    editable = document.querySelector(
      `[data-dsh-side-session-id="${targetSideSessionId}"] [data-composer-seat] [contenteditable="true"]`,
    );
  } else {
    const seats = document.querySelectorAll('[data-composer-seat] [contenteditable="true"]');
    for (const el of seats) {
      if (!el.closest('[data-dsh-side-chat]')) {
        editable = el;
        break;
      }
    }
  }
  if (!editable || typeof editable.focus !== 'function') return false;
  try {
    editable.focus({ preventScroll: true });
    const sel = window.getSelection?.();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(editable);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return true;
  } catch {
    return false;
  }
}

export function createSelectionOverlay(React, { ctx, controller, highlights, translate }) {
  const h = React.createElement;
  const SessionFindBar = createSessionFindBar(React, { ctx, translate });

  return function SelectionOverlay() {
    const [activeSessionId, setActiveSessionId] = React.useState(() => ctx.sidebarRight?.mounted?.getSnapshot?.() || null);
    const [localeTick, setLocaleTick] = React.useState(0);
    const [selection, setSelection] = React.useState(null);
    const [composerOpen, setComposerOpen] = React.useState(false);
    const [comment, setComment] = React.useState('');
    const [error, setError] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [barWidth, setBarWidth] = React.useState(260);
    const [barHeight, setBarHeight] = React.useState(42);
    const [pins, setPins] = React.useState([]);
    const [activePinId, setActivePinId] = React.useState(null);
    const [pinPinned, setPinPinned] = React.useState(false);
    const [pinEditing, setPinEditing] = React.useState(false);
    const [pinEditText, setPinEditText] = React.useState('');
    const [pinBusy, setPinBusy] = React.useState(false);
    const barRef = React.useRef(null);
    const inputRef = React.useRef(null);
    const pinCardRef = React.useRef(null);
    const pinCloseTimerRef = React.useRef(null);
    const composerOpenRef = React.useRef(false);
    composerOpenRef.current = composerOpen;

    void localeTick;

    React.useEffect(() => {
      if (typeof ctx.locale?.subscribe !== 'function') return undefined;
      return ctx.locale.subscribe(() => setLocaleTick((v) => v + 1));
    }, []);

    React.useEffect(() => {
      const mounted = ctx.sidebarRight?.mounted;
      if (!mounted || typeof mounted.subscribe !== 'function') return undefined;
      const syncSession = () => {
        const sid = mounted.getSnapshot() || null;
        setActiveSessionId(sid);
        if (sid) void controller.refresh(sid);
      };
      syncSession();
      return mounted.subscribe(syncSession);
    }, []);

    React.useEffect(() => {
      if (!activeSessionId) {
        highlights.clear();
        setPins([]);
        return undefined;
      }
      let debounceTimer = null;
      let frameId = null;
      const collectVisiblePins = () => {
        const pendingMain = controller.getPendingComposerAnnotations(activeSessionId);
        const bundle = controller.getBundle(activeSessionId);
        const allPins = [...computeVisiblePins(pendingMain, { sessionId: activeSessionId })];
        if (typeof document !== 'undefined') {
          for (const side of bundle.sideChats) {
            const childPending = controller.getPendingComposerAnnotations(side.sideSessionId);
            if (childPending.length === 0) continue;
            const sideRoot = document.querySelector(`[data-dsh-side-session-id="${side.sideSessionId}"]`);
            if (!sideRoot) continue;
            const sideRect = sideRoot.getBoundingClientRect();
            if (sideRect.width <= 0 || sideRect.height <= 0) continue;
            allPins.push(...computeVisiblePins(childPending, {
              sessionId: side.sideSessionId,
              scopeRoot: sideRoot,
              strictScope: true,
            }));
          }
        }
        return allPins;
      };
      const runSync = () => {
        const pendingMain = controller.getPendingComposerAnnotations(activeSessionId);
        const bundle = controller.getBundle(activeSessionId);
        const allItems = [...pendingMain, ...bundle.parentAnnotations];
        const hideRules = [];
        const mainHidden = controller.getHiddenTurns(activeSessionId);
        for (const t of mainHidden) {
          hideRules.push(`[data-conversation-scroll] [data-chat-turn="${t}"] { display: none !important; }`);
        }
        for (const side of bundle.sideChats) {
          const childPending = controller.getPendingComposerAnnotations(side.sideSessionId);
          allItems.push(...childPending);
          const sideHidden = controller.getHiddenTurns(side.sideSessionId);
          for (const t of sideHidden) {
            hideRules.push(`[data-dsh-side-session-id="${side.sideSessionId}"] [data-chat-turn="${t}"] { display: none !important; }`);
          }
        }
        // Keep side chats unaffected by main session's hidden turn rules.
        if (mainHidden.length > 0) {
          for (const t of mainHidden) {
            hideRules.push(`[data-dsh-side-chat] [data-chat-turn="${t}"] { display: revert !important; }`);
          }
          for (const side of bundle.sideChats) {
            for (const t of controller.getHiddenTurns(side.sideSessionId)) {
              hideRules.push(`[data-dsh-side-session-id="${side.sideSessionId}"] [data-chat-turn="${t}"] { display: none !important; }`);
            }
          }
        }
        if (typeof document !== 'undefined') {
          let styleTag = document.querySelector('style[data-dsh-side-hidden-turns="1"]');
          if (hideRules.length > 0) {
            if (!styleTag) {
              styleTag = document.createElement('style');
              styleTag.setAttribute('data-dsh-side-hidden-turns', '1');
              styleTag.setAttribute('data-plugin', 'dsh-margin');
              document.head.appendChild(styleTag);
            }
            styleTag.textContent = hideRules.join('\n');
          } else if (styleTag) {
            styleTag.textContent = '';
          }
        }
        highlights.sync(allItems);
        setPins(collectVisiblePins());
      };
      const scheduleSync = () => {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          runSync();
        }, 120);
      };
      const schedulePinReposition = () => {
        if (frameId !== null) return;
        frameId = window.requestAnimationFrame(() => {
          frameId = null;
          setPins(collectVisiblePins());
        });
      };
      runSync();
      const unsub = controller.subscribe(scheduleSync);
      document.addEventListener('scroll', schedulePinReposition, true);
      window.addEventListener('resize', schedulePinReposition);
      let observer = null;
      if (typeof MutationObserver === 'function' && document.body) {
        observer = new MutationObserver((records) => {
          const relevant = records.some((rec) => {
            const target = rec.target instanceof Element ? rec.target : rec.target?.parentElement;
            return !target?.closest('[data-dsh-side-ui]');
          });
          if (relevant) scheduleSync();
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      }
      return () => {
        unsub();
        document.removeEventListener('scroll', schedulePinReposition, true);
        window.removeEventListener('resize', schedulePinReposition);
        if (observer) observer.disconnect();
        if (debounceTimer) clearTimeout(debounceTimer);
        if (frameId !== null) window.cancelAnimationFrame(frameId);
        if (typeof document !== 'undefined') {
          document.querySelector('style[data-dsh-side-hidden-turns="1"]')?.remove();
        }
      };
    }, [activeSessionId]);

    React.useEffect(() => {
      let checkTimer = null;
      let pointerActive = false;

      const handleSelectionTrigger = () => {
        checkTimer = null;
        if (composerOpenRef.current) return;
        const captured = captureCurrentSelection();
        setSelection(captured);
        if (captured) setError('');
      };

      const scheduleSelectionCheck = (delayMs = 16) => {
        if (checkTimer !== null) clearTimeout(checkTimer);
        checkTimer = setTimeout(handleSelectionTrigger, delayMs);
      };

      const handlePointerUp = (event) => {
        pointerActive = false;
        const target = event?.target instanceof Element ? event.target : null;
        if (target?.closest('[data-dsh-side-ui]')) return;
        scheduleSelectionCheck(16);
      };

      const handleMouseUp = (event) => {
        pointerActive = false;
        const target = event?.target instanceof Element ? event.target : null;
        if (target?.closest('[data-dsh-side-ui]')) return;
        // MouseEvent carries the real click count (detail 2 = double-click, 3 = triple-click line select).
        if (event?.detail >= 2) {
          scheduleSelectionCheck(24);
        }
      };

      const handleDoubleClick = (event) => {
        pointerActive = false;
        const target = event?.target instanceof Element ? event.target : null;
        if (target?.closest('[data-dsh-side-ui]')) return;
        scheduleSelectionCheck(20);
      };

      const handleSelectionChange = () => {
        if (pointerActive || composerOpenRef.current) return;
        scheduleSelectionCheck(60);
      };

      const handleKeyUp = (event) => {
        if (event.key === 'Escape') {
          if (checkTimer !== null) {
            clearTimeout(checkTimer);
            checkTimer = null;
          }
          setComposerOpen(false);
          setSelection(null);
          setError('');
          return;
        }
        if (event.shiftKey || event.key === 'a' || event.key === 'A') {
          scheduleSelectionCheck(16);
        }
      };

      const handlePointerDown = (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('[data-dsh-side-ui]')) return;
        pointerActive = true;
        if (checkTimer !== null) {
          clearTimeout(checkTimer);
          checkTimer = null;
        }
        if (composerOpenRef.current) {
          setComposerOpen(false);
          setError('');
        }
        setSelection(null);
      };

      const handlePointerCancel = () => {
        pointerActive = false;
      };

      const handleViewportMove = () => {
        if (!composerOpenRef.current) {
          setSelection(null);
        }
      };

      document.addEventListener('pointerup', handlePointerUp, true);
      document.addEventListener('mouseup', handleMouseUp, true);
      document.addEventListener('pointercancel', handlePointerCancel, true);
      document.addEventListener('dblclick', handleDoubleClick, true);
      document.addEventListener('selectionchange', handleSelectionChange);
      document.addEventListener('keyup', handleKeyUp, true);
      document.addEventListener('pointerdown', handlePointerDown, true);
      document.addEventListener('scroll', handleViewportMove, true);
      window.addEventListener('resize', handleViewportMove);
      window.addEventListener('blur', handlePointerCancel);
      return () => {
        if (checkTimer !== null) clearTimeout(checkTimer);
        document.removeEventListener('pointerup', handlePointerUp, true);
        document.removeEventListener('mouseup', handleMouseUp, true);
        document.removeEventListener('pointercancel', handlePointerCancel, true);
        document.removeEventListener('dblclick', handleDoubleClick, true);
        document.removeEventListener('selectionchange', handleSelectionChange);
        document.removeEventListener('keyup', handleKeyUp, true);
        document.removeEventListener('pointerdown', handlePointerDown, true);
        document.removeEventListener('scroll', handleViewportMove, true);
        window.removeEventListener('resize', handleViewportMove);
        window.removeEventListener('blur', handlePointerCancel);
      };
    }, []);

    React.useEffect(() => {
      if (composerOpen && inputRef.current) {
        inputRef.current.focus();
      }
    }, [composerOpen]);

    React.useEffect(() => {
      if (!composerOpen && barRef.current) {
        const rect = barRef.current.getBoundingClientRect();
        const measuredW = Math.ceil(rect.width);
        const measuredH = Math.ceil(rect.height);
        if (measuredW > 0 && Math.abs(measuredW - barWidth) > 3) {
          setBarWidth(measuredW);
        }
        if (measuredH > 0 && Math.abs(measuredH - barHeight) > 2) {
          setBarHeight(measuredH);
        }
      }
    }, [composerOpen, selection, barWidth, barHeight]);

    const cancelPinCloseTimer = React.useCallback(() => {
      if (pinCloseTimerRef.current) {
        clearTimeout(pinCloseTimerRef.current);
        pinCloseTimerRef.current = null;
      }
    }, []);

    const closePinCard = React.useCallback(() => {
      cancelPinCloseTimer();
      setActivePinId(null);
      setPinPinned(false);
      setPinEditing(false);
      setPinEditText('');
    }, [cancelPinCloseTimer]);

    React.useEffect(() => () => {
      cancelPinCloseTimer();
    }, [cancelPinCloseTimer]);

    React.useEffect(() => {
      closePinCard();
    }, [activeSessionId, closePinCard]);

    React.useEffect(() => {
      if (activePinId && !pins.some((p) => p.id === activePinId)) {
        closePinCard();
      }
    }, [activePinId, pins, closePinCard]);

    React.useEffect(() => {
      if (selection && activePinId && !pinPinned && !pinEditing) {
        closePinCard();
      }
    }, [selection, activePinId, pinPinned, pinEditing, closePinCard]);

    React.useEffect(() => {
      if (!activePinId) return undefined;
      const handleOutside = (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('[data-dsh-side-ui="annotation-pin-card"], [data-dsh-side-ui="annotation-pin"]')) return;
        closePinCard();
      };
      const handleKeyDown = (event) => {
        if (event.key !== 'Escape') return;
        if (pinEditing) {
          setPinEditing(false);
          setPinEditText('');
        } else {
          closePinCard();
        }
      };
      document.addEventListener('pointerdown', handleOutside, true);
      document.addEventListener('keydown', handleKeyDown, true);
      return () => {
        document.removeEventListener('pointerdown', handleOutside, true);
        document.removeEventListener('keydown', handleKeyDown, true);
      };
    }, [activePinId, pinEditing, closePinCard]);

    const findBarEl = h(SessionFindBar, { activeSessionId });

    if (!activeSessionId) return findBarEl;

    const schedulePinClose = () => {
      if (pinPinned || pinEditing) return;
      cancelPinCloseTimer();
      pinCloseTimerRef.current = setTimeout(() => {
        pinCloseTimerRef.current = null;
        setActivePinId(null);
      }, 180);
    };

    const handlePinHover = (pin) => {
      cancelPinCloseTimer();
      if (pinEditing && activePinId && activePinId !== pin.id) return;
      if (activePinId !== pin.id) {
        setActivePinId(pin.id);
        setPinPinned(false);
        setPinEditing(false);
        setPinEditText('');
      }
    };

    const handlePinClick = (pin, e) => {
      e.stopPropagation();
      cancelPinCloseTimer();
      highlights.locateAndPulse(pin.item);
      if (activePinId === pin.id && pinPinned) {
        closePinCard();
        return;
      }
      setActivePinId(pin.id);
      setPinPinned(true);
      if (activePinId !== pin.id) {
        setPinEditing(false);
        setPinEditText('');
      }
    };

    const handlePinSaveEdit = async (pin) => {
      const trimmed = pinEditText.trim();
      if (!trimmed || pinBusy) return;
      setPinBusy(true);
      try {
        await controller.updateAnnotation({
          sessionId: pin.sessionId || pin.item.sessionId || activeSessionId,
          id: pin.item.id,
          comment: trimmed,
        });
        setPins((prev) => prev.map((p) => (
          p.id === pin.id ? { ...p, item: { ...p.item, comment: trimmed } } : p
        )));
        setPinEditing(false);
        setPinEditText('');
      } finally {
        setPinBusy(false);
      }
    };

    const handlePinDelete = async (pin) => {
      if (pinBusy) return;
      setPinBusy(true);
      try {
        await controller.deleteAnnotation({
          sessionId: pin.sessionId || pin.item.sessionId || activeSessionId,
          id: pin.item.id,
        });
        closePinCard();
      } finally {
        setPinBusy(false);
      }
    };

    const activePin = activePinId ? pins.find((p) => p.id === activePinId) || null : null;

    let pinCardEl = null;
    if (activePin) {
      const vw = (typeof window !== 'undefined' && window.innerWidth) || 1024;
      const vh = (typeof window !== 'undefined' && window.innerHeight) || 768;
      const cardWidth = Math.min(420, Math.max(280, vw - 24));
      const cardLeft = Math.max(12, Math.min(activePin.left - 16, vw - cardWidth - 12));
      const pinVisualTop = Math.max(12, activePin.top - 24);
      const pinVisualBottom = activePin.top + 4;
      const placeAbove = pinVisualTop >= 210 || pinVisualTop >= vh - pinVisualBottom;
      const cardStyle = placeAbove
        ? { left: `${cardLeft}px`, bottom: `${Math.max(12, vh - pinVisualTop + 8)}px`, width: `${cardWidth}px` }
        : { left: `${cardLeft}px`, top: `${Math.max(12, pinVisualBottom + 8)}px`, width: `${cardWidth}px` };
      const item = activePin.item;

      pinCardEl = h('div', {
        ref: pinCardRef,
        className: 'dsh-side-dock-card dsh-side-pin-card',
        'data-dsh-side-ui': 'annotation-pin-card',
        style: cardStyle,
        onMouseEnter: cancelPinCloseTimer,
        onMouseLeave: schedulePinClose,
        onPointerDown: (e) => { e.stopPropagation(); },
      },
      h('div', { className: 'dsh-side-dock-list' },
        h('div', { className: 'dsh-side-dock-item' },
          h('div', { className: 'dsh-side-dock-num' }, `${activePin.index}.`),
          h('div', { className: 'dsh-side-dock-content' },
            h('div', { className: 'dsh-side-dock-item-top' },
              h('div', { className: 'dsh-side-dock-label' },
                translate('dock.selectedText'),
                item.anchor?.label
                  ? h('span', { className: 'dsh-side-dock-source' }, item.anchor.label)
                  : null),
              h('div', { className: 'dsh-side-dock-item-actions' },
                h('button', {
                  type: 'button',
                  className: 'dsh-side-icon-btn',
                  title: translate('annotations.edit'),
                  'aria-label': translate('annotations.edit'),
                  onClick: () => {
                    setPinPinned(true);
                    setPinEditing(true);
                    setPinEditText(item.comment || '');
                  },
                },
                h('svg', { viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
                  h('path', { d: 'M11.4 2.6a1.4 1.4 0 0 1 2 2L5.6 12.4 2.5 13.5l1.1-3.1 7.8-7.8Z' }))),
                h('button', {
                  type: 'button',
                  className: 'dsh-side-icon-btn dsh-side-icon-btn--danger',
                  title: translate('annotations.delete'),
                  'aria-label': translate('annotations.delete'),
                  disabled: pinBusy,
                  onClick: () => { void handlePinDelete(activePin); },
                },
                h('svg', { viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
                  h('path', { d: 'M3 4.5h10M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.2' }))))),
            h('div', {
              className: 'dsh-side-dock-selected',
              title: translate('annotations.locate'),
              onClick: () => { highlights.locateAndPulse(item); },
            }, item.selectedText),
            (pinEditing || item.comment)
              ? h('div', { className: 'dsh-side-dock-label', style: { marginTop: '6px' } }, translate('dock.userComment'))
              : null,
            pinEditing
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' } },
                h('textarea', {
                  className: 'dsh-side-textarea',
                  value: pinEditText,
                  autoFocus: true,
                  onChange: (e) => setPinEditText(e.target.value),
                  onKeyDown: (e) => {
                    if (e.isComposing || e.nativeEvent?.isComposing) return;
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handlePinSaveEdit(activePin);
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setPinEditing(false);
                      setPinEditText('');
                    }
                  },
                }),
                h('div', { className: 'dsh-side-note-actions' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-side-btn dsh-side-btn--primary',
                    disabled: pinBusy || !pinEditText.trim(),
                    onClick: () => { void handlePinSaveEdit(activePin); },
                  }, translate('annotations.save')),
                  h('button', {
                    type: 'button',
                    className: 'dsh-side-btn',
                    onClick: () => {
                      setPinEditing(false);
                      setPinEditText('');
                    },
                  }, translate('annotations.cancel'))))
              : (item.comment ? h('div', { className: 'dsh-side-dock-comment' }, item.comment) : null)))));
    }

    const pinElements = pins.map((pin) => h('button', {
      key: `pin-${pin.sessionId || 'main'}-${pin.id}`,
      type: 'button',
      className: 'dsh-side-pin',
      'data-dsh-side-ui': 'annotation-pin',
      'data-active': activePinId === pin.id ? 'true' : undefined,
      'aria-expanded': String(activePinId === pin.id),
      'aria-label': `${pin.index}: ${pin.item.comment || pin.item.selectedText}`,
      style: { left: `${pin.left}px`, top: `${pin.top}px` },
      onMouseEnter: () => handlePinHover(pin),
      onMouseLeave: schedulePinClose,
      onClick: (e) => handlePinClick(pin, e),
    }, String(pin.index)));

    const pinLayer = h(React.Fragment, null, pinElements, pinCardEl);

    if (!selection) {
      return h(React.Fragment, null, findBarEl, pinLayer);
    }

    const localeLang = resolveActiveLocaleCode(ctx);
    const targetAnnotationSessionId = selection.sideSessionId || activeSessionId;

    const closeAll = () => {
      setComposerOpen(false);
      setSelection(null);
      setComment('');
      setError('');
      try { window.getSelection()?.removeAllRanges(); } catch { /* ignore */ }
    };

    const handleAskSideDirect = async () => {
      if (busy) return;
      setBusy(true);
      setError('');
      try {
        const res = await controller.openOrForkSideChat(activeSessionId, {
          preferredSideSessionId: selection.sideSessionId || undefined,
          snippet: selection.text,
          attachSnippet: { text: selection.text, anchor: selection.anchor },
        });
        const sideId = res?.record?.sideSessionId || selection.sideSessionId || null;
        closeAll();
        if (sideId) {
          window.setTimeout(() => { focusComposerForSession(sideId); }, 120);
        }
      } catch (err) {
        setError(String(err?.message || err));
      } finally {
        setBusy(false);
      }
    };

    const handleSave = async () => {
      if (busy) return;
      const trimmed = comment.trim();
      const targetSideId = selection.sideSessionId || null;
      setBusy(true);
      setError('');
      try {
        await controller.addAnnotation({
          sessionId: targetAnnotationSessionId,
          selectedText: selection.text,
          comment: trimmed,
          tag: 'comment',
          anchor: selection.anchor,
        });
        closeAll();
        // Return keyboard focus to the target composer so a second Enter sends immediately.
        window.requestAnimationFrame(() => {
          if (!focusComposerForSession(targetSideId)) {
            window.setTimeout(() => { focusComposerForSession(targetSideId); }, 40);
          }
        });
      } catch (err) {
        setError(String(err?.message || err));
      } finally {
        setBusy(false);
      }
    };

    if (!composerOpen) {
      const barPos = placeFloatingBox(selection.rect, barWidth, barHeight, { preferAbove: true });
      return h(React.Fragment, null,
        findBarEl,
        pinLayer,
        h('div', {
          ref: barRef,
          className: 'dsh-side-selection-bar',
          'data-dsh-side-ui': 'selection-bar',
          style: { left: `${barPos.left}px`, top: `${barPos.top}px` },
          onPointerDown: (e) => { e.preventDefault(); e.stopPropagation(); },
        },
        h('button', {
          type: 'button',
          className: 'dsh-side-pill-btn',
          disabled: busy,
          onClick: () => {
            setComposerOpen(true);
            setError('');
          },
        }, translate('selection.addToChat')),
        h('button', {
          type: 'button',
          className: 'dsh-side-pill-btn dsh-side-pill-btn--accent',
          disabled: busy,
          onClick: () => { void handleAskSideDirect(); },
        }, busy ? '…' : translate('selection.askSide'))),
        error
          ? h('div', {
            className: 'dsh-side-floating-error',
            'data-dsh-side-ui': 'selection-error',
            role: 'alert',
            style: { left: `${barPos.left}px`, top: `${Math.min((window.innerHeight || 768) - 52, barPos.top + barHeight + 8)}px` },
          }, error)
          : null);
    }

    const capsuleWidth = Math.min(380, (window.innerWidth || 1024) - 24);
    const capPos = placeFloatingBox(selection.rect, capsuleWidth, 52, { preferAbove: true });
    return h(React.Fragment, null,
      findBarEl,
      pinLayer,
      h('div', {
        className: 'dsh-side-capsule',
        'data-dsh-side-ui': 'popover',
        role: 'dialog',
        'aria-label': translate('popover.title'),
        style: { left: `${capPos.left}px`, top: `${capPos.top}px`, width: `${capsuleWidth}px` },
        onPointerDown: (e) => { e.stopPropagation(); },
      },
      h('input', {
        ref: inputRef,
        type: 'text',
        className: 'dsh-side-capsule-input',
        value: comment,
        placeholder: translate('popover.placeholder'),
        onChange: (e) => {
          setComment(e.target.value);
          if (error) setError('');
        },
        onKeyDown: (e) => {
          if (e.isComposing || e.nativeEvent?.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            void handleSave();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            closeAll();
          }
        },
      }),
      h('button', {
        type: 'button',
        className: 'dsh-side-capsule-submit',
        title: translate('popover.save'),
        'aria-label': translate('popover.save'),
        disabled: busy,
        onClick: () => { void handleSave(); },
      },
      h('svg', {
        viewBox: '0 0 18 18', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
      },
      h('path', { d: 'M4 9.5L7.5 13L14 5.5' })))),
      error
        ? h('div', {
          className: 'dsh-side-floating-error',
          'data-dsh-side-ui': 'selection-error',
          role: 'alert',
          style: { left: `${capPos.left}px`, top: `${Math.min((window.innerHeight || 768) - 52, capPos.top + 58)}px` },
        }, error)
        : null);
  };
}
