export function createSentNotesUserText(React, ReactDOM, { translate }) {
  const h = React.createElement;

  return function SentNotesUserText({ node, ellipsis = false }) {
    const data = node?.data || { count: 0, items: [], hasTrailingText: false };
    const count = Number(data.count || data.items?.length || 0);
    const items = Array.isArray(data.items) ? data.items : [];
    const [open, setOpen] = React.useState(false);
    const [pinned, setPinned] = React.useState(false);
    const [rect, setRect] = React.useState(null);
    const pillRef = React.useRef(null);
    const cardRef = React.useRef(null);
    const closeTimerRef = React.useRef(null);

    const measure = React.useCallback(() => {
      if (!pillRef.current) return;
      const r = pillRef.current.getBoundingClientRect();
      setRect({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width });
    }, []);

    React.useEffect(() => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    }, []);

    React.useEffect(() => {
      if (!open) return undefined;
      measure();
      const onDown = (event) => {
        const target = event.target instanceof Node ? event.target : null;
        if (pillRef.current?.contains(target) || cardRef.current?.contains(target)) return;
        setOpen(false);
        setPinned(false);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') {
          setOpen(false);
          setPinned(false);
        }
      };
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', measure);
      return () => {
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', measure);
      };
    }, [open, measure]);

    if (count <= 0) return null;

    if (ellipsis) {
      return h('span', { className: 'dsh-side-sent-inline-chip' }, `${count} ${translate('dock.noteCountSuffix')} `);
    }

    const cancelClose = () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };

    const scheduleClose = () => {
      if (pinned) return;
      cancelClose();
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setOpen(false);
      }, 180);
    };

    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const cardWidth = Math.min(440, Math.max(280, vw - 24));
    const cardLeft = rect ? Math.max(12, Math.min(rect.right - cardWidth, vw - cardWidth - 12)) : 16;
    const placeAbove = rect ? rect.top > 240 : true;
    const cardStyle = rect
      ? (placeAbove
        ? { left: `${cardLeft}px`, bottom: `${Math.max(16, vh - rect.top + 8)}px`, width: `${cardWidth}px` }
        : { left: `${cardLeft}px`, top: `${Math.min(vh - 120, rect.bottom + 8)}px`, width: `${cardWidth}px` })
      : { left: '16px', top: '16px', width: `${cardWidth}px` };

    const card = open && rect && items.length > 0
      ? h('div', {
        ref: cardRef,
        className: 'dsh-side-dock-card dsh-side-sent-card',
        'data-dsh-side-ui': 'sent-notes-card',
        style: cardStyle,
        onMouseEnter: cancelClose,
        onMouseLeave: scheduleClose,
      },
      h('div', { className: 'dsh-side-dock-list' },
        items.map((item, idx) => h('div', { key: `${item.index}-${idx}`, className: 'dsh-side-dock-item' },
          h('div', { className: 'dsh-side-dock-num' }, `${idx + 1}.`),
          h('div', { className: 'dsh-side-dock-content' },
            h('div', { className: 'dsh-side-dock-label' },
              item.selector ? translate('dock.htmlElement') : (item.location ? translate('dock.visualRegion') : translate('dock.selectedText')),
              item.source ? h('span', { className: 'dsh-side-dock-source' }, item.source) : null),
            item.location
              ? h('div', { className: 'dsh-side-sent-location' }, item.location)
              : null,
            h('div', { className: 'dsh-side-dock-selected', style: { cursor: 'default' } }, item.selectedText),
            item.comment
              ? h(React.Fragment, null,
                h('div', { className: 'dsh-side-dock-label', style: { marginTop: '6px' } }, translate('dock.userComment')),
                h('div', { className: 'dsh-side-dock-comment' }, item.comment))
              : null)))))
      : null;

    const portaled = card && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined'
      ? ReactDOM.createPortal(card, document.body)
      : card;

    return h('span', {
      className: data.hasTrailingText ? 'dsh-side-sent-notes-wrap dsh-side-sent-notes-wrap--block' : 'dsh-side-sent-notes-wrap',
      'data-dsh-side-ui': 'sent-notes',
    },
    h('button', {
      ref: pillRef,
      type: 'button',
      className: 'dsh-side-sent-pill',
      'aria-expanded': String(open),
      onMouseEnter: () => {
        cancelClose();
        measure();
        setOpen(true);
      },
      onMouseLeave: scheduleClose,
      onClick: (e) => {
        e.stopPropagation();
        measure();
        setPinned((prev) => {
          const next = !prev;
          setOpen(next);
          return next;
        });
      },
    },
    h('svg', {
      viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': 'true',
    },
    h('path', { d: 'M3 3.5h10a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H6.5L3 14V4.5a1 1 0 0 1 1-1Z' }),
    h('line', { x1: 5.5, y1: 6.5, x2: 10.5, y2: 6.5 }),
    h('line', { x1: 5.5, y1: 9, x2: 8.8, y2: 9 })),
    h('span', null, `${count} ${translate('dock.noteCountSuffix')}`)),
    portaled);
  };
}
