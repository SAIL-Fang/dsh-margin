import { MAX_SELECTED_TEXT } from '../shared/constants.js';
import { buildTextAnchor } from '../shared/text-anchor.js';
import { formatSideChatSnippetPrompt } from '../shared/review-formatter.js';
import { resolveActiveLocaleCode } from './api-client.js';
import { findRangeForAnnotation } from './highlight-manager.js';
import { createSessionFindBar } from './find-bar.js';

function isExcludedElement(node) {
  const el = node && node.nodeType === 1 ? node : node?.parentElement;
  if (!el || typeof el.closest !== 'function') return true;
  if (el.closest('[data-dsh-side-ui], [data-text-interaction-surface], input, textarea, [contenteditable="true"], button, select')) {
    return true;
  }
  return false;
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

  const range = sel.getRangeAt(0);
  if (isExcludedElement(range.startContainer) || isExcludedElement(range.endContainer)) {
    return null;
  }

  const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  const firstRect = rects.length > 0 ? rects[0] : range.getBoundingClientRect();
  const lastRect = rects.length > 0 ? rects[rects.length - 1] : firstRect;
  const boundsRect = range.getBoundingClientRect();
  const anchorRect = firstRect && (firstRect.width > 0 || firstRect.height > 0) ? firstRect : boundsRect;
  if (!anchorRect || (anchorRect.width === 0 && anchorRect.height === 0)) return null;

  const commonEl = range.commonAncestorContainer.nodeType === 1
    ? range.commonAncestorContainer
    : range.commonAncestorContainer.parentElement;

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

function computeVisiblePins(annotations) {
  const pins = [];
  if (!Array.isArray(annotations) || annotations.length === 0 || typeof document === 'undefined') return pins;
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;

  for (let i = 0; i < annotations.length; i += 1) {
    const item = annotations[i];
    const range = findRangeForAnnotation(item);
    if (!range) continue;
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
    const targetRect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();
    if (!targetRect || (targetRect.width === 0 && targetRect.height === 0)) continue;

    const el = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
    const scrollContainer = el?.closest('[data-conversation-scroll]');
    if (scrollContainer) {
      const sRect = scrollContainer.getBoundingClientRect();
      const composer = scrollContainer.querySelector('[data-composer-seat]');
      const bottomLimit = composer ? Math.min(sRect.bottom, composer.getBoundingClientRect().top) : sRect.bottom;
      if (targetRect.bottom < sRect.top + 8 || targetRect.top > bottomLimit - 8) continue;
      if (targetRect.right < sRect.left || targetRect.left > sRect.right) continue;
    } else if (targetRect.bottom < 0 || targetRect.top > vh || targetRect.right < 0 || targetRect.left > vw) {
      continue;
    }

    pins.push({
      id: item.id,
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
    const barRef = React.useRef(null);
    const inputRef = React.useRef(null);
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
        setPins(computeVisiblePins(pendingMain));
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
          const pendingMain = controller.getPendingComposerAnnotations(activeSessionId);
          setPins(computeVisiblePins(pendingMain));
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
      const handleSelectionTrigger = () => {
        if (composerOpenRef.current) return;
        const captured = captureCurrentSelection();
        setSelection(captured);
        if (captured) setError('');
      };

      const handlePointerUp = () => {
        setTimeout(handleSelectionTrigger, 12);
      };

      const handleKeyUp = (event) => {
        if (event.key === 'Escape') {
          setComposerOpen(false);
          setSelection(null);
          setError('');
          return;
        }
        if (event.shiftKey || event.key === 'a' || event.key === 'A') {
          setTimeout(handleSelectionTrigger, 12);
        }
      };

      const handlePointerDown = (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('[data-dsh-side-ui]')) return;
        if (composerOpenRef.current) {
          setComposerOpen(false);
          setError('');
        }
        setSelection(null);
      };

      const handleViewportMove = () => {
        if (!composerOpenRef.current) {
          setSelection(null);
        }
      };

      document.addEventListener('pointerup', handlePointerUp, true);
      document.addEventListener('keyup', handleKeyUp, true);
      document.addEventListener('pointerdown', handlePointerDown, true);
      document.addEventListener('scroll', handleViewportMove, true);
      window.addEventListener('resize', handleViewportMove);
      return () => {
        document.removeEventListener('pointerup', handlePointerUp, true);
        document.removeEventListener('keyup', handleKeyUp, true);
        document.removeEventListener('pointerdown', handlePointerDown, true);
        document.removeEventListener('scroll', handleViewportMove, true);
        window.removeEventListener('resize', handleViewportMove);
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

    const findBarEl = h(SessionFindBar, { activeSessionId });

    if (!activeSessionId) return findBarEl;

    const pinElements = pins.map((pin) => h('button', {
      key: `pin-${pin.id}`,
      type: 'button',
      className: 'dsh-side-pin',
      'data-dsh-side-ui': 'annotation-pin',
      title: pin.item.comment || pin.item.selectedText,
      'aria-label': `${pin.index}: ${pin.item.comment || pin.item.selectedText}`,
      style: { left: `${pin.left}px`, top: `${pin.top}px` },
      onClick: (e) => {
        e.stopPropagation();
        highlights.locateAndPulse(pin.item);
      },
    }, String(pin.index)));

    if (!selection) {
      return h(React.Fragment, null, findBarEl, pinElements);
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
        pinElements,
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
      pinElements,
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
