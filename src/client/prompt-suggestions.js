import {
  derivePickedOptions,
  extractTrailingOptions,
  toggleSuggestionInDraft,
} from '../shared/prompt-suggestions.js';

const LG_MAX_DIM = 384;
const LG_IOR = 1.46;
const LG_MAX_TILT = Math.tan(Math.PI / 2 - Math.asin(1 / LG_IOR));
const LG_MAP_CACHE = new Map();
const LG_MAP_CACHE_CAP = 64;

function lgClamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function lgRoundedRectSdf(x, y, hx, hy, r) {
  const dx = Math.abs(x) - hx + r;
  const dy = Math.abs(y) - hy + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function lgRoundedRectPath(w, h, r) {
  const cr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  const fmt = (n) => n.toFixed(2);
  if (cr < 0.5) return `M0 0H${fmt(w)}V${fmt(h)}H0Z`;
  const arc = (x, y) => `A${fmt(cr)} ${fmt(cr)} 0 0 1 ${fmt(x)} ${fmt(y)}`;
  return `M${fmt(cr)} 0H${fmt(w - cr)}${arc(w, cr)}V${fmt(h - cr)}${arc(w - cr, h)}H${fmt(cr)}${arc(0, h - cr)}V${fmt(cr)}${arc(cr, 0)}Z`;
}

function lgBuildDisplacementMap(w, h, radius, bevel) {
  if (typeof document === 'undefined') return '';
  const key = `${w}x${h}r${radius}b${bevel.toFixed(1)}`;
  const cached = LG_MAP_CACHE.get(key);
  if (cached !== undefined) return cached;

  const scale = Math.min(1, LG_MAX_DIM / Math.max(w, h));
  const cw = Math.max(2, Math.round(w * scale));
  const ch = Math.max(2, Math.round(h * scale));
  const r = Math.max(0, Math.min(radius, Math.min(w, h) / 2)) * scale;
  const b = Math.max(1, bevel * scale);

  let url = '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const c2d = canvas.getContext('2d');
    if (!c2d) return '';
    const img = c2d.createImageData(cw, ch);
    const px = img.data;
    const hx = cw / 2;
    const hy = ch / 2;
    const eps = 0.75;
    const gamma = 1 - 0.62 * 0.18;
    for (let y = 0; y < ch; y += 1) {
      const py = y + 0.5 - hy;
      for (let x = 0; x < cw; x += 1) {
        const idx = (y * cw + x) * 4;
        const pxCoord = x + 0.5 - hx;
        let red = 128;
        let blue = 128;
        const d = lgRoundedRectSdf(pxCoord, py, hx, hy, r);
        if (d > -b * 1.4 && d < 0.5) {
          const gx = lgRoundedRectSdf(pxCoord + eps, py, hx, hy, r) - lgRoundedRectSdf(pxCoord - eps, py, hx, hy, r);
          const gy = lgRoundedRectSdf(pxCoord, py + eps, hx, hy, r) - lgRoundedRectSdf(pxCoord, py - eps, hx, hy, r);
          const gl = Math.hypot(gx, gy) || 1;
          const t = lgClamp01(-d / b);
          const theta = Math.asin(lgClamp01(1 - t));
          const refracted = Math.tan(theta - Math.asin(Math.sin(theta) / LG_IOR)) / LG_MAX_TILT;
          const fade = lgClamp01((1 - t) / 0.35);
          let mag = (lgClamp01(refracted) ** gamma) * fade * fade * (3 - 2 * fade);
          if (d > -0.5) mag *= lgClamp01(0.5 - d);
          red = Math.round(128 + (gx / gl) * 127 * mag);
          blue = Math.round(128 + (gy / gl) * 127 * mag);
        }
        px[idx] = red;
        px[idx + 1] = 128;
        px[idx + 2] = blue;
        px[idx + 3] = 255;
      }
    }
    c2d.putImageData(img, 0, 0);
    url = canvas.toDataURL();
  } catch {
    url = '';
  }
  if (url) {
    if (LG_MAP_CACHE.size >= LG_MAP_CACHE_CAP) {
      const oldest = LG_MAP_CACHE.keys().next().value;
      if (oldest !== undefined) LG_MAP_CACHE.delete(oldest);
    }
    LG_MAP_CACHE.set(key, url);
  }
  return url;
}

function lgBuildRimMask(w, h, radius, strokeW, blurStd) {
  const pathD = lgRoundedRectPath(w, h, radius);
  const stroke = (sw, op) => `<path d="${pathD}" fill="none" stroke="#fff" stroke-opacity="${op}" stroke-width="${sw.toFixed(2)}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><filter id="s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${blurStd.toFixed(2)}"/></filter></defs><g filter="url(#s)">${stroke(strokeW, 0.32)}${stroke(strokeW * 0.55, 0.6)}${stroke(strokeW * 0.22, 1)}</g></svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

const TERMINAL_NON_ASSISTANT_KINDS = new Set([
  'user',
  'steering',
  'tool-call',
  'turn-error',
  'turn-max-tokens',
]);

const EMPTY_ASSISTANT_STATE = Object.freeze({
  key: '',
  turn: null,
  endedWithAssistant: false,
  blockedByChat: false,
  text: '',
});

export function isSameLatestAssistantState(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.key === b.key
    && a.turn === b.turn
    && a.endedWithAssistant === b.endedWithAssistant
    && a.blockedByChat === b.blockedByChat
    && a.text === b.text;
}

export function extractLatestAssistantState(snapshot) {
  if (!snapshot || !Array.isArray(snapshot.order) || !snapshot.nodes || typeof snapshot.nodes.get !== 'function') {
    return EMPTY_ASSISTANT_STATE;
  }
  const order = snapshot.order;
  for (let i = order.length - 1; i >= 0; i -= 1) {
    const key = order[i];
    const node = snapshot.nodes.get(key);
    if (!node || node.visibility === 'hidden') continue;
    const kind = node.kind;
    if (kind === 'assistant-step') {
      const data = node.data || {};
      if (data.status !== 'settled') {
        return {
          key: '',
          turn: data.turn ?? null,
          endedWithAssistant: false,
          blockedByChat: true,
          text: '',
        };
      }
      const blocks = Array.isArray(data.blocks) ? data.blocks : [];
      const textParts = [];
      for (const block of blocks) {
        if (block?.kind === 'text' && typeof block.text === 'string' && block.text.trim()) {
          textParts.push(block.text);
        }
      }
      const seq = data.finalNode?.seq ?? node.anchorSeq ?? key;
      return {
        key: `${data.turn ?? ''}:${data.step ?? ''}:${seq}`,
        turn: data.turn ?? null,
        endedWithAssistant: true,
        blockedByChat: false,
        text: textParts.join('\n'),
      };
    }
    if (TERMINAL_NON_ASSISTANT_KINDS.has(kind)) {
      // Latest visible conversation node is a newer user message, steering input, tool call, or error.
      return {
        key: '',
        turn: null,
        endedWithAssistant: false,
        blockedByChat: true,
        text: '',
      };
    }
    // Skip non-blocking trailing metadata/chrome nodes (turn-tail, turn-process, turn-trigger,
    // system-prompt update notices, inherited-history, compaction, slash commands, context, etc.).
  }
  return EMPTY_ASSISTANT_STATE;
}

function focusSessionComposer(ctx, sessionId) {
  try {
    const binding = ctx.sessions?.binding?.(sessionId);
    const conv = typeof ctx.get === 'function' ? ctx.get('conversation') : ctx.conversation;
    if (binding?.ctx && typeof conv?.input?.for === 'function') {
      conv.input.for(binding.ctx).focus();
    }
  } catch {
    // Best-effort focus restoration.
  }
}

export function createPromptSuggestionsComponents(React, ReactDOM, { ctx, controller, translate }) {
  const h = React.createElement;

  function LiquidGlassLayers({ hostRef, radius = 10, frost = 6 }) {
    const [size, setSize] = React.useState({ width: 0, height: 0 });
    const filterIdRef = React.useRef(`dsh-lg-${Math.random().toString(36).slice(2, 9)}`);

    React.useEffect(() => {
      const el = hostRef?.current;
      if (!el || typeof ResizeObserver !== 'function') return undefined;
      let timer = null;
      let initialized = false;
      const update = (w, hVal) => {
        const nw = Math.round(w);
        const nh = Math.round(hVal);
        if (nw <= 1 || nh <= 1) return;
        setSize((prev) => (prev.width === nw && prev.height === nh ? prev : { width: nw, height: nh }));
      };
      if (el.clientWidth > 1 && el.clientHeight > 1) {
        initialized = true;
        update(el.clientWidth, el.clientHeight);
      }
      const ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        const w = el.clientWidth || rect?.width || 0;
        const hVal = el.clientHeight || rect?.height || 0;
        if (!initialized) {
          initialized = true;
          update(w, hVal);
        } else {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => update(w, hVal), 90);
        }
      });
      ro.observe(el);
      return () => {
        ro.disconnect();
        if (timer) clearTimeout(timer);
      };
    }, [hostRef]);

    const { width, height } = size;
    const bevel = width > 1 && height > 1
      ? Math.max(2.2, 0.45 * Math.min(Math.min(width, height) * 0.22, 18))
      : 0;
    const mapHref = React.useMemo(
      () => (width > 1 && height > 1 ? lgBuildDisplacementMap(width, height, radius, bevel) : ''),
      [width, height, radius, bevel],
    );
    const rimMask = React.useMemo(
      () => (mapHref && bevel > 1.8 ? lgBuildRimMask(width, height, radius, bevel * 1.25, bevel * 0.32) : ''),
      [mapHref, width, height, radius, bevel],
    );

    const hasRefract = Boolean(mapHref);
    const filterId = filterIdRef.current;
    const dispScale = (bevel * 1.05).toFixed(2);
    const layerBase = {
      position: 'absolute',
      inset: 0,
      zIndex: -1,
      pointerEvents: 'none',
      borderRadius: `${radius}px`,
      display: 'block',
    };

    return h(React.Fragment, null,
      hasRefract
        ? h('svg', {
          width: 0,
          height: 0,
          style: { position: 'absolute', pointerEvents: 'none' },
          'aria-hidden': 'true',
        },
        h('defs', null,
          h('filter', {
            id: filterId,
            x: '0%',
            y: '0%',
            width: '100%',
            height: '100%',
            colorInterpolationFilters: 'sRGB',
          },
          h('feImage', {
            href: mapHref,
            x: 0,
            y: 0,
            width,
            height,
            preserveAspectRatio: 'none',
            result: 'map',
          }),
          h('feDisplacementMap', {
            in: 'SourceGraphic',
            in2: 'map',
            scale: dispScale,
            xChannelSelector: 'R',
            yChannelSelector: 'B',
            result: 'bent',
          }),
          h('feGaussianBlur', { in: 'bent', stdDeviation: '0.32' }))))
        : null,
      hasRefract
        ? h('span', {
          'aria-hidden': 'true',
          className: 'dsh-side-lg-refract',
          style: {
            ...layerBase,
            backdropFilter: `url(#${filterId})`,
            WebkitBackdropFilter: `url(#${filterId})`,
          },
        })
        : null,
      h('span', {
        'aria-hidden': 'true',
        className: 'dsh-side-lg-frost',
        style: { ...layerBase, overflow: 'hidden' },
      },
      h('span', {
        className: 'dsh-side-lg-frost-core',
        style: {
          position: 'absolute',
          inset: `${-frost * 2}px`,
          display: 'block',
          backdropFilter: `blur(${frost}px) saturate(1.75)`,
          WebkitBackdropFilter: `blur(${frost}px) saturate(1.75)`,
        },
      })),
      h('span', {
        'aria-hidden': 'true',
        className: 'dsh-side-lg-rim',
        style: layerBase,
      }),
      h('span', {
        'aria-hidden': 'true',
        className: 'dsh-side-lg-border',
        style: layerBase,
      }),
      rimMask
        ? h('span', {
          'aria-hidden': 'true',
          className: 'dsh-side-lg-band',
          style: {
            ...layerBase,
            maskImage: rimMask,
            WebkitMaskImage: rimMask,
            maskSize: '100% 100%',
            WebkitMaskSize: '100% 100%',
            maskRepeat: 'no-repeat',
            WebkitMaskRepeat: 'no-repeat',
          },
        })
        : null);
  }

  function SuggestionChip({
    option,
    index,
    isPicked,
    multiActive,
    busy,
    showTabHint,
    onSingleClick,
    onDoubleClick,
    onSendNow,
    onHoverStart,
    onHoverEnd,
  }) {
    const clickTimerRef = React.useRef(null);
    const hostRef = React.useRef(null);

    React.useEffect(() => () => {
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    }, []);

    const handleMainClick = (e) => {
      if (busy) return;
      // Normal click when nothing picked -> send immediately; Shift+Click -> toggle immediately.
      if (!multiActive || e.shiftKey) {
        onSingleClick(option, e);
        return;
      }
      // In multi-select mode (non-Shift click): debounce 210ms so double-click can send without toggling.
      if (e.detail >= 2) return;
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
      const synthetic = { shiftKey: false, detail: 1 };
      clickTimerRef.current = setTimeout(() => {
        clickTimerRef.current = null;
        onSingleClick(option, synthetic);
      }, 210);
    };

    const handleMainDoubleClick = (e) => {
      if (busy) return;
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      e.preventDefault();
      e.stopPropagation();
      onDoubleClick(option, isPicked);
    };

    const handleSendArrowClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (busy) return;
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      onSendNow(option, isPicked);
    };

    const chipClass = `dsh-side-suggestion-chip${isPicked ? ' dsh-side-suggestion-chip--picked' : ''}${multiActive ? ' dsh-side-suggestion-chip--split' : ''}`;

    const handleEnter = (e) => {
      onHoverStart(option, isPicked, index, e.currentTarget);
    };

    if (!multiActive) {
      return h('button', {
        ref: hostRef,
        type: 'button',
        className: chipClass,
        disabled: busy,
        'data-dsh-side-suggestion': option,
        'aria-pressed': 'false',
        onMouseDown: (e) => { e.preventDefault(); },
        onMouseEnter: handleEnter,
        onMouseLeave: onHoverEnd,
        onFocus: handleEnter,
        onBlur: onHoverEnd,
        onClick: handleMainClick,
      },
      h(LiquidGlassLayers, { hostRef, radius: 11, frost: 6 }),
      h('span', { className: 'dsh-side-suggestion-text' }, option));
    }

    return h('span', {
      ref: hostRef,
      className: chipClass,
      'data-dsh-side-suggestion': option,
      'data-picked': isPicked ? 'true' : 'false',
      onMouseEnter: handleEnter,
      onMouseLeave: onHoverEnd,
    },
    h(LiquidGlassLayers, { hostRef, radius: 11, frost: 7 }),
    h('button', {
      type: 'button',
      className: 'dsh-side-suggestion-main',
      disabled: busy,
      'aria-pressed': String(isPicked),
      onMouseDown: (e) => { e.preventDefault(); },
      onClick: handleMainClick,
      onDoubleClick: handleMainDoubleClick,
    },
    isPicked
      ? h('svg', {
        className: 'dsh-side-suggestion-check',
        viewBox: '0 0 12 12',
        width: 11,
        height: 11,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M2.2 6.3 4.8 8.9 9.8 3.4' }))
      : null,
    h('span', { className: 'dsh-side-suggestion-text' }, option)),
    h('button', {
      type: 'button',
      className: 'dsh-side-suggestion-send',
      disabled: busy,
      title: translate('suggestions.sendNow'),
      'aria-label': translate('suggestions.sendNow'),
      onMouseDown: (e) => { e.preventDefault(); },
      onClick: handleSendArrowClick,
    },
    h('svg', {
      viewBox: '0 0 16 16',
      width: 13,
      height: 13,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.8,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    h('path', { d: 'M8 13V3.5M4 7.5 8 3.5l4 4' }))));
  }

  function PromptSuggestionsBar({ sessionId, useSession, useChat, useInput, inputActions }) {
    const [tick, setTick] = React.useState(0);
    const [dismissedKey, setDismissedKey] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [pickedList, setPickedList] = React.useState([]);
    const [hoverTip, setHoverTip] = React.useState(null);
    const prevRunningRef = React.useRef(false);
    const escArmedRef = React.useRef(false);

    const running = typeof useSession === 'function' ? useSession((s) => Boolean(s?.running)) : false;
    const readOnly = typeof useSession === 'function'
      ? useSession((s) => Boolean(s?.removed || (s?.subagent != null && s?.subagent?.address?.mode !== 'continuable')))
      : false;
    const openState = typeof useSession === 'function'
      ? useSession((s) => (typeof s?.openState === 'string' ? s.openState : ''))
      : '';
    const draft = typeof useInput === 'function' ? useInput((s) => (typeof s?.draft === 'string' ? s.draft : '')) : '';
    const latestAssistant = typeof useChat === 'function'
      ? useChat(extractLatestAssistantState, isSameLatestAssistantState)
      : EMPTY_ASSISTANT_STATE;

    React.useEffect(() => {
      setDismissedKey('');
    }, [sessionId]);

    React.useEffect(() => {
      const unsub = controller.subscribe(() => setTick((v) => v + 1));
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      return () => {
        unsub();
        unsubLocale();
      };
    }, []);

    // Refresh bundle whenever the session changes, opens, finishes a turn, or settles a new assistant step.
    React.useEffect(() => {
      if (!sessionId) return undefined;
      const wasRunning = prevRunningRef.current;
      prevRunningRef.current = running;
      if (running) {
        setHoverTip(null);
        return undefined;
      }
      void controller.refresh(sessionId, { force: wasRunning });
      let retryTimer = null;
      if (wasRunning) {
        retryTimer = setTimeout(() => {
          void controller.refresh(sessionId, { force: true });
        }, 220);
      }
      return () => {
        if (retryTimer) clearTimeout(retryTimer);
      };
    }, [sessionId, running, openState, latestAssistant.key]);

    void tick;

    const enabled = typeof controller.getPromptSuggestionsEnabled === 'function'
      ? controller.getPromptSuggestionsEnabled()
      : true;

    const stored = sessionId && enabled ? controller.getPromptSuggestions(sessionId) : null;
    const fallbackParsed = (!stored && enabled && latestAssistant.endedWithAssistant && latestAssistant.text)
      ? extractTrailingOptions(latestAssistant.text)
      : null;

    const options = React.useMemo(() => {
      if (!enabled || running || readOnly || !sessionId) return [];
      // Only hide persisted suggestions when chat snapshot explicitly shows a newer
      // user message, steering input, tool call, error, or unsettled assistant step.
      if (typeof useChat === 'function' && latestAssistant.blockedByChat) return [];
      if (stored && Array.isArray(stored.options) && stored.options.length > 0) {
        return stored.options;
      }
      if (fallbackParsed && fallbackParsed.matched && fallbackParsed.options.length > 0) {
        return fallbackParsed.options;
      }
      return [];
    }, [enabled, running, readOnly, sessionId, useChat, latestAssistant.blockedByChat, stored, fallbackParsed]);

    const sourceKey = stored?.sourceKey || latestAssistant.key || options.join('\0');
    const visible = options.length > 0 && dismissedKey !== sourceKey;

    // Reset local picked list whenever suggestions change or session changes.
    React.useEffect(() => {
      setPickedList([]);
      setHoverTip(null);
    }, [sessionId, sourceKey]);

    // Keep picked chips in sync when the user manually edits or clears the composer.
    const activePicked = React.useMemo(() => {
      if (!visible || options.length === 0) return [];
      if (!draft.trim()) return [];
      const inferred = derivePickedOptions(draft, options);
      if (inferred.length > 0) return inferred;
      return pickedList.filter((item) => draft.includes(item));
    }, [visible, options, draft, pickedList]);

    const pickedSet = React.useMemo(() => new Set(activePicked), [activePicked]);
    const multiActive = activePicked.length > 0;

    // Tab to fill the first suggestion when composer is empty (matches Kiro Crew).
    React.useEffect(() => {
      if (!visible || options.length === 0 || draft !== '' || typeof document === 'undefined') return undefined;
      const handleTabFill = (event) => {
        if (event.isComposing) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const editable = target.closest('[contenteditable="true"]');
        if (!editable || !editable.closest('[data-composer-seat]')) return;
        const sideRoot = editable.closest('[data-dsh-side-session-id]');
        const targetSid = sideRoot
          ? sideRoot.getAttribute('data-dsh-side-session-id')
          : (ctx.sidebarRight?.mounted?.getSnapshot?.() || null);
        if (targetSid !== sessionId) return;

        if (event.key === 'Escape') {
          escArmedRef.current = true;
          return;
        }
        const wasEsc = escArmedRef.current;
        escArmedRef.current = false;
        if (event.key !== 'Tab' || wasEsc || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) {
          return;
        }
        const currentText = (editable.textContent || '').replace(/\u200B/g, '').trim();
        if (currentText !== '') return;
        if (typeof inputActions?.setDraft !== 'function') return;
        event.preventDefault();
        event.stopPropagation();
        const first = options[0];
        inputActions.setDraft(first);
        setPickedList([first]);
        focusSessionComposer(ctx, sessionId);
      };
      document.addEventListener('keydown', handleTabFill, true);
      return () => {
        document.removeEventListener('keydown', handleTabFill, true);
      };
    }, [visible, options, draft, sessionId, inputActions]);

    const submitTextImmediately = React.useCallback(async (text, clearDraft) => {
      const clean = typeof text === 'string' ? text.trim() : '';
      if (!clean || busy) return;
      setBusy(true);
      setHoverTip(null);
      setDismissedKey(sourceKey);
      setPickedList([]);
      try {
        if (clearDraft && typeof inputActions?.setDraft === 'function') {
          inputActions.setDraft('');
        }
        await controller.sendSuggestionNow(sessionId, clean);
      } finally {
        setBusy(false);
      }
    }, [busy, sourceKey, inputActions, sessionId]);

    const toggleOptionInComposer = React.useCallback((option) => {
      const next = toggleSuggestionInDraft(draft, activePicked, option, options);
      setPickedList(next.picked);
      if (typeof inputActions?.setDraft === 'function') {
        inputActions.setDraft(next.draft);
        focusSessionComposer(ctx, sessionId);
      }
    }, [draft, activePicked, options, inputActions, sessionId]);

    const handleChipClick = React.useCallback((option, event) => {
      if (busy) return;
      if (event?.shiftKey || multiActive) {
        toggleOptionInComposer(option);
        return;
      }
      // Single click (no Shift, nothing picked): send immediately!
      void submitTextImmediately(option, false);
    }, [busy, multiActive, toggleOptionInComposer, submitTextImmediately]);

    const handleChipDoubleClick = React.useCallback((option, isPicked) => {
      if (busy) return;
      if (isPicked) {
        const textToSend = draft.trim() || activePicked.join('，') || option;
        void submitTextImmediately(textToSend, true);
      } else {
        void submitTextImmediately(option, false);
      }
    }, [busy, draft, activePicked, submitTextImmediately]);

    const handleChipSendArrow = React.useCallback((option, isPicked) => {
      if (busy) return;
      if (isPicked) {
        const textToSend = draft.trim() || activePicked.join('，') || option;
        void submitTextImmediately(textToSend, true);
      } else {
        void submitTextImmediately(option, false);
      }
    }, [busy, draft, activePicked, submitTextImmediately]);

    const handleHoverStart = React.useCallback((option, isPicked, index, el) => {
      if (!el || typeof el.getBoundingClientRect !== 'function') return;
      const rect = el.getBoundingClientRect();
      let hint;
      if (isPicked) {
        hint = `${translate('suggestions.tooltipRemove')} · ${translate('suggestions.tooltipArrow')}`;
      } else if (multiActive) {
        hint = `${translate('suggestions.tooltipAdd')} · ${translate('suggestions.tooltipArrow')}`;
      } else {
        hint = translate('suggestions.tooltipInstant');
        if (index === 0 && draft === '') {
          hint = `${hint} · ${translate('suggestions.tooltipTab')}`;
        }
      }
      setHoverTip({
        option,
        hint,
        left: rect.left,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
      });
    }, [multiActive, draft]);

    const handleHoverEnd = React.useCallback(() => {
      setHoverTip(null);
    }, []);

    const handleDismiss = () => {
      setDismissedKey(sourceKey);
      setHoverTip(null);
      setPickedList([]);
      void controller.clearPromptSuggestions(sessionId);
    };

    if (!visible) return null;

    const winW = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 768;
    const tipNode = hoverTip
      ? h('div', {
        className: 'dsh-side-suggestion-tooltip',
        role: 'tooltip',
        'data-dsh-side-ui': 'suggestion-tooltip',
        style: {
          left: `${Math.max(12, Math.min(hoverTip.left, winW - 340))}px`,
          bottom: `${Math.max(12, winH - hoverTip.top + 8)}px`,
        },
      },
      h('div', { className: 'dsh-side-suggestion-tooltip-title' }, hoverTip.option),
      h('div', { className: 'dsh-side-suggestion-tooltip-hint' }, hoverTip.hint))
      : null;

    const portaledTip = tipNode && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined'
      ? ReactDOM.createPortal(tipNode, document.body)
      : null;

    return h('div', {
      className: 'dsh-side-suggestions-bar',
      role: 'group',
      'aria-label': translate('suggestions.groupLabel'),
      'data-dsh-side-ui': 'prompt-suggestions',
    },
    h('div', { className: 'dsh-side-suggestions-rail' },
      options.map((option, index) => h(SuggestionChip, {
        key: `${sourceKey}:${option}`,
        option,
        index,
        isPicked: pickedSet.has(option),
        multiActive,
        busy,
        showTabHint: index === 0 && !multiActive && draft === '',
        onSingleClick: handleChipClick,
        onDoubleClick: handleChipDoubleClick,
        onSendNow: handleChipSendArrow,
        onHoverStart: handleHoverStart,
        onHoverEnd: handleHoverEnd,
      }))),
    h('button', {
      type: 'button',
      className: 'dsh-side-suggestions-dismiss',
      title: translate('suggestions.dismiss'),
      'aria-label': translate('suggestions.dismiss'),
      onMouseDown: (e) => { e.preventDefault(); },
      onClick: handleDismiss,
    },
    h('svg', {
      viewBox: '0 0 12 12',
      width: 11,
      height: 11,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.7,
      strokeLinecap: 'round',
      'aria-hidden': 'true',
    },
    h('path', { d: 'M3 3l6 6M9 3l-6 6' }))),
    portaledTip);
  }

  function PromptSuggestionsSettingsRow() {
    const [tick, setTick] = React.useState(0);
    React.useEffect(() => {
      const unsub = controller.subscribe(() => setTick((v) => v + 1));
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      return () => {
        unsub();
        unsubLocale();
      };
    }, []);
    void tick;

    const enabled = typeof controller.getPromptSuggestionsEnabled === 'function'
      ? controller.getPromptSuggestionsEnabled()
      : true;

    return h('div', {
      className: 'dsh-side-settings-row',
      'data-dsh-side-ui': 'prompt-suggestions-setting',
    },
    h('div', { className: 'dsh-side-settings-left' },
      h('span', { className: 'dsh-side-settings-icon', 'aria-hidden': 'true' },
        h('svg', {
          viewBox: '0 0 20 20',
          width: 18,
          height: 18,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.6,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('path', { d: 'M3.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5H8l-4 3v-3H3.5A1.5 1.5 0 0 1 2 13.5V6a1.5 1.5 0 0 1 1.5-1.5Z' }),
        h('path', { d: 'M7.5 9.75h3.5M9.25 8v3.5M13.5 8v3.5' }))),
      h('div', { className: 'dsh-side-settings-text' },
        h('div', { className: 'dsh-side-settings-title' }, translate('suggestions.settingTitle')),
        h('div', { className: 'dsh-side-settings-desc' }, translate('suggestions.settingDesc')))),
    h('button', {
      type: 'button',
      role: 'switch',
      'aria-checked': String(enabled),
      'aria-label': translate('suggestions.settingTitle'),
      className: `dsh-side-switch${enabled ? ' dsh-side-switch--on' : ''}`,
      onClick: () => {
        void controller.setPromptSuggestionsEnabled(!enabled);
      },
    },
    h('span', { className: 'dsh-side-switch-thumb' })));
  }

  return {
    PromptSuggestionsBar,
    PromptSuggestionsSettingsRow,
  };
}
