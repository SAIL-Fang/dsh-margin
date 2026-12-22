function findDisabledNativeSendButton(dockEl) {
  if (!dockEl || typeof dockEl.closest !== 'function') return null;
  const seat = dockEl.closest('[data-composer-seat]') || dockEl.parentElement;
  if (!seat) return null;
  const buttons = seat.querySelectorAll('button[disabled]');
  for (let i = buttons.length - 1; i >= 0; i -= 1) {
    const btn = buttons[i];
    if (btn.closest('[data-dsh-side-ui]')) continue;
    if (btn.getAttribute('aria-busy') === 'true' || btn.hasAttribute('data-sending')) continue;
    if (btn.querySelector('rect, circle')) continue;
    if (!btn.querySelector('svg path')) continue;
    const rect = btn.getBoundingClientRect();
    if (rect.width >= 24 && rect.width <= 48 && rect.height >= 24 && rect.height <= 48) {
      return { button: btn, rect };
    }
  }
  return null;
}

function resolveComposerCard(seat, editable) {
  const cardFromEditable = editable && typeof editable.closest === 'function'
    ? editable.closest('[data-composer-card]')
    : null;
  if (cardFromEditable) return cardFromEditable;
  const resolvedSeat = seat
    || (editable && typeof editable.closest === 'function' ? editable.closest('[data-composer-seat]') : null);
  if (resolvedSeat && typeof resolvedSeat.querySelector === 'function') {
    return resolvedSeat.querySelector('[data-composer-card]');
  }
  return null;
}

export function composerHasDraftOrAttachments({ seat, editable, inputState } = {}) {
  if (inputState && typeof inputState === 'object') {
    if (typeof inputState.draft === 'string' && inputState.draft.trim() !== '') return true;
    if (Array.isArray(inputState.attachmentIds) && inputState.attachmentIds.length > 0) return true;
    if (typeof inputState.attachmentCount === 'number' && inputState.attachmentCount > 0) return true;
  }
  if (editable) {
    const draftText = (editable.textContent || '').replace(/\u200B/g, '').trim();
    if (draftText !== '') return true;
    if (typeof editable.querySelector === 'function' && editable.querySelector('[data-lexical-decorator="true"]')) {
      return true;
    }
  }
  // Defense-in-depth fallback when `useInput`/`input` is unavailable:
  // DSH renders pasted/attached image thumbnails inside `[data-composer-card]`.
  const card = resolveComposerCard(seat, editable);
  if (card && typeof card.querySelectorAll === 'function') {
    const imgs = card.querySelectorAll('img');
    for (let i = 0; i < imgs.length; i += 1) {
      if (!imgs[i].closest?.('[data-dsh-side-ui]')) return true;
    }
  }
  return false;
}

export function composerHasOpenMenu({ seat, editable } = {}) {
  const card = resolveComposerCard(seat, editable);
  if (card && typeof card.querySelector === 'function') {
    const overlay = card.querySelector('[data-composer-overlay]');
    if (overlay && overlay.querySelector('[role="listbox"], [role="option"], [role="menu"]')) {
      return true;
    }
  }
  const resolvedSeat = seat
    || (editable && typeof editable.closest === 'function' ? editable.closest('[data-composer-seat]') : null);
  if (resolvedSeat && typeof resolvedSeat.querySelector === 'function') {
    const openMenuBtn = resolvedSeat.querySelector('button[aria-haspopup="listbox"][aria-expanded="true"]');
    if (openMenuBtn && !openMenuBtn.closest?.('[data-dsh-side-ui]')) return true;
  }
  return false;
}

export function composerHasNativeContent({ seat, editable, inputState } = {}) {
  if (inputState && typeof inputState.phase === 'string' && inputState.phase !== 'plain') return true;
  if (composerHasDraftOrAttachments({ seat, editable, inputState })) return true;
  if (composerHasOpenMenu({ seat, editable })) return true;
  return false;
}

export function createComposerNotesDock(React, ReactDOM, { ctx, controller, highlights, translate }) {
  const h = React.createElement;

  return function ComposerNotesDock({ sessionId, useInput, input, inputActions }) {
    const [tick, setTick] = React.useState(0);
    const [open, setOpen] = React.useState(false);
    const [pinned, setPinned] = React.useState(false);
    const [editingId, setEditingId] = React.useState(null);
    const [editText, setEditText] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [anchorRect, setAnchorRect] = React.useState(null);
    const [sendBtnRect, setSendBtnRect] = React.useState(null);
    const dockRef = React.useRef(null);
    const chipRef = React.useRef(null);
    const cardRef = React.useRef(null);
    const closeTimerRef = React.useRef(null);

    const inputDraft = typeof useInput === 'function'
      ? useInput((s) => (typeof s?.draft === 'string' ? s.draft : ''))
      : (typeof input?.draft === 'string' ? input.draft : '');
    const inputAttachmentCount = typeof useInput === 'function'
      ? useInput((s) => (Array.isArray(s?.attachmentIds) ? s.attachmentIds.length : 0))
      : (Array.isArray(input?.attachmentIds) ? input.attachmentIds.length : 0);
    const inputPhase = typeof useInput === 'function'
      ? useInput((s) => (typeof s?.phase === 'string' ? s.phase : 'plain'))
      : (typeof input?.phase === 'string' ? input.phase : 'plain');
    const hasInputStore = typeof useInput === 'function' || Boolean(input && typeof input === 'object');
    const liveInputState = hasInputStore
      ? { draft: inputDraft, attachmentCount: inputAttachmentCount, phase: inputPhase }
      : null;
    const inputStateRef = React.useRef(liveInputState);
    inputStateRef.current = liveInputState;
    const hasNativeInputState = Boolean(
      liveInputState && (
        liveInputState.draft.trim() !== ''
        || liveInputState.attachmentCount > 0
        || liveInputState.phase !== 'plain'
      ),
    );

    React.useEffect(() => {
      const unsub = controller.subscribe(() => setTick((v) => v + 1));
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      if (sessionId) void controller.refresh(sessionId);
      return () => {
        unsub();
        unsubLocale();
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      };
    }, [sessionId]);

    void tick;

    const pending = sessionId ? controller.getPendingComposerAnnotations(sessionId) : [];
    const hasVisualSnapshots = pending.length > 0 && typeof controller.hasVisualImageSnapshotsForAnnotations === 'function'
      ? controller.hasVisualImageSnapshotsForAnnotations(pending)
      : false;
    const attachVisualImages = typeof controller.getAttachVisualImages === 'function'
      ? controller.getAttachVisualImages()
      : true;

    const measureAnchor = React.useCallback(() => {
      if (!chipRef.current) return;
      const rect = chipRef.current.getBoundingClientRect();
      setAnchorRect({
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
      });
    }, []);

    React.useEffect(() => {
      if (!open) return undefined;
      measureAnchor();
      const handleOutside = (event) => {
        const target = event.target instanceof Node ? event.target : null;
        if (chipRef.current?.contains(target) || cardRef.current?.contains(target)) return;
        setOpen(false);
        setPinned(false);
        setEditingId(null);
      };
      const handleKey = (event) => {
        if (event.key === 'Escape') {
          setOpen(false);
          setPinned(false);
          setEditingId(null);
        }
      };
      document.addEventListener('pointerdown', handleOutside, true);
      document.addEventListener('keydown', handleKey, true);
      window.addEventListener('resize', measureAnchor);
      return () => {
        document.removeEventListener('pointerdown', handleOutside, true);
        document.removeEventListener('keydown', handleKey, true);
        window.removeEventListener('resize', measureAnchor);
      };
    }, [open, measureAnchor]);

    React.useEffect(() => {
      if (pending.length === 0 && open) {
        setOpen(false);
        setPinned(false);
        setEditingId(null);
      }
    }, [pending.length, open]);

    React.useEffect(() => {
      if (!sessionId || pending.length === 0) return undefined;
      const handleEmptyComposerEnter = (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.isComposing) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        const editable = target.closest('[contenteditable="true"]');
        const editableSeat = editable ? editable.closest('[data-composer-seat]') : null;
        if (!editable || !editableSeat) return;
        // Scope to the matching session's composer (main vs specific side chat).
        const dockSeat = dockRef.current?.closest?.('[data-composer-seat]') || null;
        if (dockSeat) {
          if (editableSeat !== dockSeat) return;
        } else {
          const sideRoot = editable.closest('[data-dsh-side-session-id]');
          const targetSid = sideRoot
            ? sideRoot.getAttribute('data-dsh-side-session-id')
            : (ctx.sidebarRight?.mounted?.getSnapshot?.() || null);
          if (targetSid !== sessionId) return;
        }
        // Only intercept when the composer is genuinely empty (no draft text, no pasted/attached
        // images or files, no lexical decorators, and no open command menu). Otherwise let DSH's
        // native Enter handler submit so installSendInterceptor merges pending annotations with
        // the composer's attachments and text.
        if (composerHasNativeContent({ seat: editableSeat, editable, inputState: inputStateRef.current })) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        void controller.sendPendingAnnotationsNow(sessionId);
      };
      document.addEventListener('keydown', handleEmptyComposerEnter, true);
      return () => {
        document.removeEventListener('keydown', handleEmptyComposerEnter, true);
      };
    }, [sessionId, pending.length]);

    // Mirror an active bright Send button directly over DSH's disabled bottom-right ↑ button
    // whenever annotations are attached and the composer has no native draft text or attachments.
    React.useEffect(() => {
      if (!sessionId || pending.length === 0 || hasNativeInputState) {
        setSendBtnRect(null);
        return undefined;
      }
      let frameId = null;
      const syncSendOverlay = () => {
        if (frameId !== null) return;
        frameId = window.requestAnimationFrame(() => {
          frameId = null;
          const seat = dockRef.current?.closest('[data-composer-seat]') || dockRef.current?.parentElement;
          const editable = seat?.querySelector?.('[contenteditable="true"]') || null;
          if (composerHasNativeContent({ seat, editable, inputState: inputStateRef.current })) {
            setSendBtnRect((prev) => (prev === null ? prev : null));
            return;
          }
          const hit = findDisabledNativeSendButton(dockRef.current);
          if (!hit) {
            setSendBtnRect((prev) => (prev === null ? prev : null));
            return;
          }
          const { left, top, width, height } = hit.rect;
          setSendBtnRect((prev) => (
            prev
              && Math.abs(prev.left - left) < 0.5
              && Math.abs(prev.top - top) < 0.5
              && Math.abs(prev.width - width) < 0.5
              && Math.abs(prev.height - height) < 0.5
              ? prev
              : { left, top, width, height }
          ));
        });
      };

      syncSendOverlay();
      const seat = dockRef.current?.closest('[data-composer-seat]') || dockRef.current?.parentElement;
      let observer = null;
      if (seat && typeof MutationObserver === 'function') {
        observer = new MutationObserver(syncSendOverlay);
        observer.observe(seat, {
          attributes: true,
          attributeFilter: ['disabled', 'aria-busy', 'data-sending', 'class', 'hidden'],
          childList: true,
          subtree: true,
        });
      }
      let resizeObserver = null;
      if (seat && typeof ResizeObserver === 'function') {
        resizeObserver = new ResizeObserver(syncSendOverlay);
        resizeObserver.observe(seat);
      }
      window.addEventListener('resize', syncSendOverlay);
      document.addEventListener('scroll', syncSendOverlay, true);
      return () => {
        if (frameId !== null) window.cancelAnimationFrame(frameId);
        observer?.disconnect();
        resizeObserver?.disconnect();
        window.removeEventListener('resize', syncSendOverlay);
        document.removeEventListener('scroll', syncSendOverlay, true);
      };
    }, [sessionId, pending.length, hasNativeInputState]);

    if (!sessionId || pending.length === 0) return null;

    const cancelCloseTimer = () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };

    const scheduleHoverClose = () => {
      if (pinned || editingId) return;
      cancelCloseTimer();
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setOpen(false);
      }, 180);
    };

    const handleEnter = () => {
      cancelCloseTimer();
      measureAnchor();
      setOpen(true);
    };

    const handleSaveEdit = async (item) => {
      const trimmed = editText.trim();
      if (!trimmed || busy) return;
      setBusy(true);
      try {
        await controller.updateAnnotation({ sessionId, id: item.id, comment: trimmed });
        setEditingId(null);
        setEditText('');
      } finally {
        setBusy(false);
      }
    };

    const handleDeleteOne = async (item) => {
      if (busy) return;
      setBusy(true);
      try {
        await controller.deleteAnnotation({ sessionId, id: item.id });
      } finally {
        setBusy(false);
      }
    };

    const handleClearAll = async (e) => {
      e.stopPropagation();
      if (busy) return;
      setBusy(true);
      try {
        await controller.clearPendingComposerAnnotations(sessionId);
        setOpen(false);
        setPinned(false);
      } finally {
        setBusy(false);
      }
    };

    const handleSendNow = async () => {
      if (busy) return;
      const currentInput = inputStateRef.current;
      const phase = currentInput?.phase || 'plain';
      if (phase === 'adjudicating' || phase === 'submitting' || phase === 'sending') return;
      const seat = dockRef.current?.closest?.('[data-composer-seat]') || dockRef.current?.parentElement || null;
      const editable = seat?.querySelector?.('[contenteditable="true"]') || null;
      const shouldUseNativeSubmit = phase === 'plain'
        && typeof inputActions?.submit === 'function'
        && composerHasDraftOrAttachments({ seat, editable, inputState: currentInput });
      if (shouldUseNativeSubmit) {
        setOpen(false);
        setPinned(false);
        inputActions.submit();
        return;
      }
      setBusy(true);
      try {
        await controller.sendPendingAnnotationsNow(sessionId);
        setOpen(false);
        setPinned(false);
      } finally {
        setBusy(false);
      }
    };

    const cardWidth = Math.min(460, Math.max(300, (typeof window !== 'undefined' ? window.innerWidth : 1024) - 24));
    const cardLeft = anchorRect
      ? Math.max(12, Math.min(anchorRect.left, (window.innerWidth || 1024) - cardWidth - 12))
      : 16;
    const cardBottom = anchorRect
      ? Math.max(16, (window.innerHeight || 768) - anchorRect.top + 10)
      : 80;

    const previewCard = open && anchorRect
      ? h('div', {
        ref: cardRef,
        className: 'dsh-side-dock-card',
        'data-dsh-side-ui': 'composer-dock-card',
        style: {
          left: `${cardLeft}px`,
          bottom: `${cardBottom}px`,
          width: `${cardWidth}px`,
        },
        onMouseEnter: cancelCloseTimer,
        onMouseLeave: scheduleHoverClose,
      },
      h('div', { className: 'dsh-side-dock-list' },
        pending.map((item, idx) => {
          const isEditing = editingId === item.id;
          const visual = item.anchor?.visual || null;
          const thumbUrl = visual && typeof controller.getVisualThumb === 'function'
            ? controller.getVisualThumb(item.id)
            : '';
          const sectionLabel = visual
            ? (visual.kind === 'html' ? translate('dock.htmlElement') : translate('dock.visualRegion'))
            : translate('dock.selectedText');
          return h('div', { key: item.id, className: 'dsh-side-dock-item' },
            h('div', { className: 'dsh-side-dock-num' }, `${idx + 1}.`),
            h('div', { className: 'dsh-side-dock-content' },
              h('div', { className: 'dsh-side-dock-item-top' },
                h('div', { className: 'dsh-side-dock-label' },
                  sectionLabel,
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
                      setPinned(true);
                      setEditingId(item.id);
                      setEditText(item.comment);
                    },
                  },
                  h('svg', { viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
                    h('path', { d: 'M11.4 2.6a1.4 1.4 0 0 1 2 2L5.6 12.4 2.5 13.5l1.1-3.1 7.8-7.8Z' }))),
                  h('button', {
                    type: 'button',
                    className: 'dsh-side-icon-btn dsh-side-icon-btn--danger',
                    title: translate('annotations.delete'),
                    'aria-label': translate('annotations.delete'),
                    disabled: busy,
                    onClick: () => { void handleDeleteOne(item); },
                  },
                  h('svg', { viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
                    h('path', { d: 'M3 4.5h10M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.2' }))))),
              thumbUrl
                ? h('div', { className: 'dsh-side-dock-thumb-wrap' },
                  h('img', {
                    src: thumbUrl,
                    alt: item.anchor?.label || translate('dock.visualRegion'),
                    className: 'dsh-side-dock-thumb',
                  }))
                : null,
              h('div', {
                className: 'dsh-side-dock-selected',
                title: visual ? (visual.selector || visual.filePath || '') : translate('annotations.locate'),
                onClick: () => { if (!visual) highlights.locateAndPulse(item); },
              }, item.selectedText),
              (isEditing || item.comment)
                ? h('div', { className: 'dsh-side-dock-label', style: { marginTop: '6px' } }, translate('dock.userComment'))
                : null,
              isEditing
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' } },
                  h('textarea', {
                    className: 'dsh-side-textarea',
                    value: editText,
                    autoFocus: true,
                    onChange: (e) => setEditText(e.target.value),
                    onKeyDown: (e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        void handleSaveEdit(item);
                      } else if (e.key === 'Escape') {
                        setEditingId(null);
                      }
                    },
                  }),
                  h('div', { className: 'dsh-side-note-actions' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-side-btn dsh-side-btn--primary',
                      disabled: busy || !editText.trim(),
                      onClick: () => { void handleSaveEdit(item); },
                    }, translate('annotations.save')),
                    h('button', {
                      type: 'button',
                      className: 'dsh-side-btn',
                      onClick: () => setEditingId(null),
                    }, translate('annotations.cancel'))))
                : (item.comment ? h('div', { className: 'dsh-side-dock-comment' }, item.comment) : null)));
        })),
      h('div', { className: 'dsh-side-dock-footer' },
        hasVisualSnapshots
          ? h('label', { className: 'dsh-side-dock-img-toggle' },
            h('input', {
              type: 'checkbox',
              checked: attachVisualImages,
              onChange: (e) => {
                controller.setAttachVisualImages?.(e.target.checked);
              },
            }),
            h('span', null, translate('dock.attachAnnotatedImages')))
          : h('span', { className: 'dsh-side-dock-hint' }, translate('dock.willAttachHint')),
        h('div', { className: 'dsh-side-dock-footer-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-side-mini-btn',
            onClick: () => {
              setOpen(false);
              setPinned(false);
              controller.openAnnotationsTab();
            },
          }, translate('dock.openPanel')),
          h('button', {
            type: 'button',
            className: 'dsh-side-btn dsh-side-btn--primary',
            disabled: busy,
            onClick: () => { void handleSendNow(); },
          }, translate('dock.sendNow')))))
      : null;

    const portaledCard = previewCard && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined'
      ? ReactDOM.createPortal(previewCard, document.body)
      : previewCard;

    const sendOverlayButton = sendBtnRect
      ? h('button', {
        type: 'button',
        className: 'dsh-side-native-send-overlay',
        'data-dsh-side-ui': 'native-send-overlay',
        title: translate('dock.sendNow'),
        'aria-label': translate('dock.sendNow'),
        disabled: busy,
        style: {
          left: `${sendBtnRect.left}px`,
          top: `${sendBtnRect.top}px`,
          width: `${sendBtnRect.width}px`,
          height: `${sendBtnRect.height}px`,
        },
        onMouseDown: (e) => { e.preventDefault(); },
        onClick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          void handleSendNow();
        },
      },
      busy
        ? h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, className: 'dsh-side-send-spinner', 'aria-hidden': 'true' },
          h('circle', { cx: 8, cy: 8, r: 6, fill: 'none', stroke: 'currentColor', strokeOpacity: 0.35, strokeWidth: 2 }),
          h('path', { d: 'M8 2a6 6 0 0 1 6 6', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }))
        : h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' },
          h('path', {
            d: 'M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z',
            fill: 'currentColor',
          })))
      : null;

    const portaledSendOverlay = sendOverlayButton && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined'
      ? ReactDOM.createPortal(sendOverlayButton, document.body)
      : null;

    return h('div', { ref: dockRef, className: 'dsh-side-dock-row', 'data-dsh-side-ui': 'composer-dock' },
      h('div', {
        ref: chipRef,
        className: 'dsh-side-dock-chip',
        role: 'button',
        tabIndex: 0,
        'aria-expanded': String(open),
        onMouseEnter: handleEnter,
        onMouseLeave: scheduleHoverClose,
        onClick: () => {
          measureAnchor();
          setPinned((prev) => {
            const next = !prev;
            setOpen(next);
            return next;
          });
        },
        onKeyDown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            measureAnchor();
            setPinned((prev) => {
              const next = !prev;
              setOpen(next);
              return next;
            });
          }
        },
      },
      h('svg', {
        viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': 'true',
      },
      h('path', { d: 'M3 3.5h10a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H6.5L3 14V4.5a1 1 0 0 1 1-1Z' }),
      h('line', { x1: 5.5, y1: 6.5, x2: 10.5, y2: 6.5 }),
      h('line', { x1: 5.5, y1: 9, x2: 8.8, y2: 9 })),
      h('span', { className: 'dsh-side-dock-chip-text' },
        `${pending.length} ${pending.every((item) => !item.comment) ? translate('dock.snippetCountSuffix') : translate('dock.noteCountSuffix')}`),
      h('button', {
        type: 'button',
        className: 'dsh-side-dock-chip-close',
        title: translate('dock.clearAll'),
        'aria-label': translate('dock.clearAll'),
        disabled: busy,
        onClick: (e) => { void handleClearAll(e); },
      }, '×')),
      portaledCard,
      portaledSendOverlay);
  };
}
