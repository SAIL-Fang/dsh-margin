export function createComposerNotesDock(React, ReactDOM, { ctx, controller, highlights, translate }) {
  const h = React.createElement;

  return function ComposerNotesDock({ sessionId }) {
    const [tick, setTick] = React.useState(0);
    const [open, setOpen] = React.useState(false);
    const [pinned, setPinned] = React.useState(false);
    const [editingId, setEditingId] = React.useState(null);
    const [editText, setEditText] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [anchorRect, setAnchorRect] = React.useState(null);
    const chipRef = React.useRef(null);
    const cardRef = React.useRef(null);
    const closeTimerRef = React.useRef(null);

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
        if (!editable || !editable.closest('[data-composer-seat]')) return;
        // Scope to the matching session's composer (main vs specific side chat).
        const sideRoot = editable.closest('[data-dsh-side-session-id]');
        const targetSid = sideRoot
          ? sideRoot.getAttribute('data-dsh-side-session-id')
          : (ctx.sidebarRight?.mounted?.getSnapshot?.() || null);
        if (targetSid !== sessionId) return;
        // Only intercept when composer has no typed text and no active slash command menu.
        const draftText = (editable.textContent || '').replace(/\u200B/g, '').trim();
        if (draftText !== '') return;
        if (editable.querySelector('[data-lexical-decorator="true"]')) return;
        event.preventDefault();
        event.stopPropagation();
        void controller.sendPendingAnnotationsNow(sessionId);
      };
      document.addEventListener('keydown', handleEmptyComposerEnter, true);
      return () => {
        document.removeEventListener('keydown', handleEmptyComposerEnter, true);
      };
    }, [sessionId, pending.length]);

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
          return h('div', { key: item.id, className: 'dsh-side-dock-item' },
            h('div', { className: 'dsh-side-dock-num' }, `${idx + 1}.`),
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
              h('div', {
                className: 'dsh-side-dock-selected',
                title: translate('annotations.locate'),
                onClick: () => { highlights.locateAndPulse(item); },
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
        h('span', { className: 'dsh-side-dock-hint' }, translate('dock.willAttachHint')),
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

    return h('div', { className: 'dsh-side-dock-row', 'data-dsh-side-ui': 'composer-dock' },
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
      h('button', {
        type: 'button',
        className: 'dsh-side-dock-send-btn',
        title: translate('dock.sendNow'),
        'aria-label': translate('dock.sendNow'),
        disabled: busy,
        onClick: () => { void handleSendNow(); },
      },
      h('span', null, translate('dock.sendNow')),
      h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M8 13V3M4 7l4-4 4 4' }))),
      portaledCard);
  };
}
