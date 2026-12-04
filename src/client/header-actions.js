export function createHeaderActions(React, { ctx, controller, translate }) {
  const h = React.createElement;

  return function HeaderSideActions({ sessionId }) {
    const [tick, setTick] = React.useState(0);
    const [busy, setBusy] = React.useState(false);

    React.useEffect(() => {
      const unsub = controller.subscribe(() => setTick((v) => v + 1));
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      if (sessionId) void controller.refresh(sessionId);
      return () => {
        unsub();
        unsubLocale();
      };
    }, [sessionId]);

    void tick;

    if (!sessionId) return null;

    const bundle = controller.getBundle(sessionId);
    const openCount = bundle.annotations.filter((item) => (item.status || 'open') === 'open').length
      + bundle.parentAnnotations.filter((item) => (item.status || 'open') === 'open').length;

    const handleOpenSideChat = async () => {
      if (busy) return;
      setBusy(true);
      try {
        await controller.openOrForkSideChat(sessionId);
      } catch (err) {
        const msg = `${translate('sideChat.forkError')}: ${String(err?.message || err)}`;
        try {
          const binding = ctx.sessions?.binding?.(sessionId);
          const conv = controller.conversation || (typeof ctx.get === 'function' ? ctx.get('conversation') : null);
          if (binding?.ctx && conv?.input?.for) {
            conv.input.for(binding.ctx).notify('error', msg);
          }
        } catch {
          // Best-effort notification.
        }
        ctx.sidebarRight?.openTab?.('dsh-side-chat');
      } finally {
        setBusy(false);
      }
    };

    return h('div', { className: 'dsh-side-header-group', 'data-dsh-side-ui': 'header-actions' },
      h('button', {
        type: 'button',
        className: 'dsh-side-header-btn',
        title: translate('header.sideChatTooltip'),
        disabled: busy,
        onClick: () => { void handleOpenSideChat(); },
      },
      h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        'aria-hidden': 'true',
      },
      h('rect', { x: 1.75, y: 2.25, width: 12.5, height: 11.5, rx: 2.2 }),
      h('line', { x1: 9.5, y1: 2.25, x2: 9.5, y2: 13.75 })),
      h('span', null, busy ? '…' : translate('header.sideChat'))),
      h('button', {
        type: 'button',
        className: 'dsh-side-header-btn',
        title: translate('header.annotationsTooltip'),
        onClick: () => controller.openAnnotationsTab(),
      },
      h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        'aria-hidden': 'true',
      },
      h('path', { d: 'M3 3.5h10a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H6.5L3 14V4.5a1 1 0 0 1 1-1Z' }),
      h('line', { x1: 5.5, y1: 6.5, x2: 10.5, y2: 6.5 }),
      h('line', { x1: 5.5, y1: 9, x2: 8.8, y2: 9 })),
      h('span', null, translate('header.annotations')),
      openCount > 0
        ? h('span', { className: 'dsh-side-header-badge' }, String(openCount))
        : null));
  };
}
