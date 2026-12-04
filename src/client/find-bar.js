import { findMatchesInText } from '../shared/find-matches.js';

const FIND_MATCH_HIGHLIGHT = 'dsh-side-find-match';
const FIND_CURRENT_HIGHLIGHT = 'dsh-side-find-current';
const MAX_MATCHES = 1500;

function resolveSearchRoot(scopeSideSessionId) {
  if (typeof document === 'undefined') return null;
  if (scopeSideSessionId) {
    const sideScroll = document.querySelector(`[data-dsh-side-session-id="${scopeSideSessionId}"] [data-conversation-scroll]`);
    if (sideScroll) return sideScroll;
  }
  const allScrolls = document.querySelectorAll('[data-conversation-scroll]');
  for (const el of allScrolls) {
    if (!el.closest('[data-dsh-side-chat]')) return el;
  }
  return allScrolls[0] || document.querySelector('main') || document.body;
}

function isHiddenOrIgnoredNode(textNode) {
  const parent = textNode?.parentElement;
  if (!parent) return true;
  if (parent.closest('[data-dsh-side-ui], [data-composer-seat], script, style, noscript, textarea, input')) {
    return true;
  }
  if (parent.getClientRects().length === 0) return true;
  return false;
}

function collectMatchRanges(root, query, caseSensitive) {
  if (!root || !query || typeof document === 'undefined') return [];
  const ranges = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node && ranges.length < MAX_MATCHES) {
    if (node.nodeValue && !isHiddenOrIgnoredNode(node)) {
      const remaining = MAX_MATCHES - ranges.length;
      const hits = findMatchesInText(node.nodeValue, query, {
        caseSensitive,
        maxMatches: remaining,
      });
      for (const hit of hits) {
        try {
          const r = document.createRange();
          r.setStart(node, hit.start);
          r.setEnd(node, hit.end);
          if (r.getClientRects().length > 0) {
            ranges.push(r);
          }
        } catch {
          // Skip invalid DOM ranges.
        }
      }
    }
    node = walker.nextNode();
  }
  return ranges;
}

function clearFindHighlights() {
  if (typeof CSS === 'undefined' || !CSS.highlights) return;
  try { CSS.highlights.delete(FIND_MATCH_HIGHLIGHT); } catch { /* ignore */ }
  try { CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT); } catch { /* ignore */ }
}

function paintFindHighlights(ranges, activeIndex) {
  if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
  if (!ranges || ranges.length === 0) {
    clearFindHighlights();
    return;
  }
  const activeRange = ranges[activeIndex] || null;
  const others = activeRange ? ranges.filter((r) => r !== activeRange) : ranges;
  try {
    if (others.length > 0) CSS.highlights.set(FIND_MATCH_HIGHLIGHT, new Highlight(...others));
    else CSS.highlights.delete(FIND_MATCH_HIGHLIGHT);
    if (activeRange) CSS.highlights.set(FIND_CURRENT_HIGHLIGHT, new Highlight(activeRange));
    else CSS.highlights.delete(FIND_CURRENT_HIGHLIGHT);
  } catch {
    // Ignore unsupported highlight API errors.
  }
}

function scrollRangeIntoView(range) {
  if (!range) return;
  try {
    const el = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    if (!el) return;
    const scrollContainer = el.closest('[data-conversation-scroll]');
    const rect = range.getBoundingClientRect();
    if (scrollContainer && rect && (rect.height > 0 || rect.width > 0)) {
      const containerRect = scrollContainer.getBoundingClientRect();
      const targetTop = scrollContainer.scrollTop + (rect.top - containerRect.top) - containerRect.height * 0.4;
      scrollContainer.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  } catch {
    // Ignore scroll failures.
  }
}

function computeBarPosition(root) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const width = Math.min(370, Math.max(260, vw - 24));
  if (root && typeof root.getBoundingClientRect === 'function') {
    const r = root.getBoundingClientRect();
    if (r.width > 120 && r.height > 80) {
      const left = Math.max(12, Math.min(r.right - width - 16, vw - width - 12));
      const top = Math.max(52, Math.min(r.top + 12, (window.innerHeight || 768) - 80));
      return { left, top, width };
    }
  }
  return { left: Math.max(12, vw - width - 20), top: 56, width };
}

export function createSessionFindBar(React, { ctx, translate }) {
  const h = React.createElement;

  return function SessionFindBar({ activeSessionId }) {
    const [open, setOpen] = React.useState(false);
    const [query, setQuery] = React.useState('');
    const [submittedQuery, setSubmittedQuery] = React.useState('');
    const [caseSensitive, setCaseSensitive] = React.useState(false);
    const [scopeSideSessionId, setScopeSideSessionId] = React.useState(null);
    const [matchCount, setMatchCount] = React.useState(0);
    const [activeIndex, setActiveIndex] = React.useState(0);
    const [pos, setPos] = React.useState(() => computeBarPosition(null));

    const inputRef = React.useRef(null);
    const rangesRef = React.useRef([]);
    const openRef = React.useRef(false);
    const activeIndexRef = React.useRef(0);
    openRef.current = open;
    activeIndexRef.current = activeIndex;

    const closeBar = React.useCallback(() => {
      setOpen(false);
      setSubmittedQuery('');
      rangesRef.current = [];
      setMatchCount(0);
      setActiveIndex(0);
      clearFindHighlights();
    }, []);

    const navigate = React.useCallback((delta) => {
      const list = rangesRef.current;
      if (!list || list.length === 0) return;
      const next = (activeIndexRef.current + delta + list.length) % list.length;
      setActiveIndex(next);
      paintFindHighlights(list, next);
      scrollRangeIntoView(list[next]);
    }, []);

    const runSearch = React.useCallback((q, cs, sideId, { scroll = true, preserveIndex = false, startFromEnd = false } = {}) => {
      const root = resolveSearchRoot(sideId);
      setPos(computeBarPosition(root));
      const trimmed = q;
      if (!trimmed) {
        rangesRef.current = [];
        setMatchCount(0);
        setActiveIndex(0);
        clearFindHighlights();
        return;
      }
      const found = collectMatchRanges(root, trimmed, cs);
      rangesRef.current = found;
      setMatchCount(found.length);
      if (found.length === 0) {
        setActiveIndex(0);
        clearFindHighlights();
        return;
      }
      const nextIndex = preserveIndex
        ? Math.min(activeIndexRef.current, found.length - 1)
        : (startFromEnd ? found.length - 1 : 0);
      setActiveIndex(nextIndex);
      paintFindHighlights(found, nextIndex);
      if (scroll) scrollRangeIntoView(found[nextIndex]);
    }, []);

    const submitOrStep = React.useCallback((delta) => {
      if (!query) {
        setSubmittedQuery('');
        rangesRef.current = [];
        setMatchCount(0);
        setActiveIndex(0);
        clearFindHighlights();
        return;
      }
      if (query !== submittedQuery) {
        setSubmittedQuery(query);
        runSearch(query, caseSensitive, scopeSideSessionId, {
          scroll: true,
          preserveIndex: false,
          startFromEnd: delta < 0,
        });
        return;
      }
      navigate(delta);
    }, [query, submittedQuery, caseSensitive, scopeSideSessionId, runSearch, navigate]);

    // Global Cmd+F / Ctrl+F and Cmd+G / F3 shortcut handler
    React.useEffect(() => {
      const onKeyDown = (event) => {
        const key = String(event.key || '').toLowerCase();
        const isMod = (event.metaKey || event.ctrlKey) && !event.altKey;

        if (isMod && !event.shiftKey && key === 'f') {
          const activeEl = document.activeElement instanceof Element ? document.activeElement : null;
          if (activeEl?.closest('.monaco-editor, .cm-editor, .xterm')) return;
          event.preventDefault();
          event.stopPropagation();

          // Detect whether focus or selection is inside a side chat.
          const sel = window.getSelection();
          const selNode = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).commonAncestorContainer : null;
          const selEl = selNode ? (selNode.nodeType === 1 ? selNode : selNode.parentElement) : null;
          const sideEl = (selEl || activeEl)?.closest?.('[data-dsh-side-session-id]');
          const nextSideId = sideEl ? sideEl.getAttribute('data-dsh-side-session-id') : null;
          setScopeSideSessionId(nextSideId);
          setPos(computeBarPosition(resolveSearchRoot(nextSideId)));

          const selectedText = sel && !sel.isCollapsed ? sel.toString().trim() : '';
          if (selectedText && selectedText.length <= 80 && !selectedText.includes('\n')) {
            setQuery(selectedText);
            setSubmittedQuery('');
          }

          setOpen(true);
          window.requestAnimationFrame(() => {
            if (inputRef.current) {
              inputRef.current.focus();
              inputRef.current.select();
            }
          });
          return;
        }

        if (!openRef.current) return;

        if (key === 'escape') {
          event.preventDefault();
          event.stopPropagation();
          closeBar();
          return;
        }

        if ((isMod && key === 'g') || key === 'f3') {
          event.preventDefault();
          event.stopPropagation();
          navigate(event.shiftKey ? -1 : 1);
        }
      };

      window.addEventListener('keydown', onKeyDown, true);
      return () => {
        window.removeEventListener('keydown', onKeyDown, true);
        clearFindHighlights();
      };
    }, [closeBar, navigate]);

    // Re-position on resize, and re-run only when an already-submitted query's case-sensitivity/session changes
    React.useEffect(() => {
      if (!open) {
        clearFindHighlights();
        return undefined;
      }
      if (submittedQuery) {
        runSearch(submittedQuery, caseSensitive, scopeSideSessionId, { scroll: false, preserveIndex: true });
      }
      const onResize = () => {
        setPos(computeBarPosition(resolveSearchRoot(scopeSideSessionId)));
      };
      window.addEventListener('resize', onResize);
      return () => {
        window.removeEventListener('resize', onResize);
      };
    }, [open, submittedQuery, caseSensitive, scopeSideSessionId, activeSessionId, runSearch]);

    // Refresh highlights gently if chat DOM updates while a submitted search is active
    React.useEffect(() => {
      if (!open || !submittedQuery) return undefined;
      const root = resolveSearchRoot(scopeSideSessionId);
      if (!root || typeof MutationObserver !== 'function') return undefined;
      let timer = null;
      const observer = new MutationObserver((records) => {
        const relevant = records.some((rec) => {
          const t = rec.target instanceof Element ? rec.target : rec.target?.parentElement;
          return !t?.closest('[data-dsh-side-ui]');
        });
        if (!relevant) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          timer = null;
          runSearch(submittedQuery, caseSensitive, scopeSideSessionId, { scroll: false, preserveIndex: true });
        }, 180);
      });
      observer.observe(root, { childList: true, subtree: true, characterData: true });
      return () => {
        observer.disconnect();
        if (timer) clearTimeout(timer);
      };
    }, [open, submittedQuery, caseSensitive, scopeSideSessionId, runSearch]);

    if (!open) return null;

    const hasSubmittedCurrent = Boolean(submittedQuery) && submittedQuery === query;
    const statusText = !hasSubmittedCurrent
      ? ''
      : matchCount > 0
        ? `${activeIndex + 1} / ${matchCount}`
        : translate('find.noMatches');

    return h('div', {
      className: 'dsh-side-find-bar',
      'data-dsh-side-ui': 'find-bar',
      role: 'search',
      style: { left: `${pos.left}px`, top: `${pos.top}px`, width: `${pos.width}px` },
      onPointerDown: (e) => { e.stopPropagation(); },
    },
    h('svg', {
      className: 'dsh-side-find-icon',
      viewBox: '0 0 16 16',
      width: 15,
      height: 15,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      'aria-hidden': 'true',
    },
    h('circle', { cx: 7, cy: 7, r: 4.5 }),
    h('line', { x1: 10.5, y1: 10.5, x2: 14, y2: 14 })),
    h('input', {
      ref: inputRef,
      type: 'text',
      className: 'dsh-side-find-input',
      value: query,
      placeholder: translate('find.placeholder'),
      'aria-label': translate('find.placeholder'),
      onChange: (e) => {
        const nextVal = e.target.value;
        setQuery(nextVal);
        if (!nextVal) {
          setSubmittedQuery('');
          rangesRef.current = [];
          setMatchCount(0);
          setActiveIndex(0);
          clearFindHighlights();
        }
      },
      onKeyDown: (e) => {
        if (e.isComposing || e.nativeEvent?.isComposing) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          submitOrStep(e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeBar();
        }
      },
    }),
    statusText
      ? h('span', {
        className: matchCount === 0 ? 'dsh-side-find-count dsh-side-find-count--empty' : 'dsh-side-find-count',
      }, statusText)
      : null,
    h('button', {
      type: 'button',
      className: caseSensitive ? 'dsh-side-find-btn dsh-side-find-btn--active' : 'dsh-side-find-btn',
      title: translate('find.caseSensitive'),
      'aria-label': translate('find.caseSensitive'),
      'aria-pressed': String(caseSensitive),
      onClick: () => setCaseSensitive((prev) => !prev),
    }, 'Aa'),
    h('button', {
      type: 'button',
      className: 'dsh-side-find-btn',
      title: translate('find.prev'),
      'aria-label': translate('find.prev'),
      disabled: !query || (hasSubmittedCurrent && matchCount === 0),
      onClick: () => submitOrStep(-1),
    },
    h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
      h('path', { d: 'M4 10l4-4 4 4' }))),
    h('button', {
      type: 'button',
      className: 'dsh-side-find-btn',
      title: translate('find.next'),
      'aria-label': translate('find.next'),
      disabled: !query || (hasSubmittedCurrent && matchCount === 0),
      onClick: () => submitOrStep(1),
    },
    h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round' },
      h('path', { d: 'M4 6l4 4 4-4' }))),
    h('button', {
      type: 'button',
      className: 'dsh-side-find-btn',
      title: translate('find.close'),
      'aria-label': translate('find.close'),
      onClick: closeBar,
    }, '×'));
  };
}
