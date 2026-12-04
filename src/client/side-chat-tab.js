import {
  SIDE_CHAT_KIND,
  buildSideChatAddress,
  parseSideChatAddress,
} from '../shared/constants.js';
import { analyzeSideChatHistory, buildForkContextSummary } from '../shared/fork-context.js';
import { resolveActiveLocaleCode } from './api-client.js';

export const EMBEDDED_CONVERSATION_SLOT = 'dsh-side.chat.conversation';

export function createSideChatComponents(React, { ctx, controller, translate }) {
  const h = React.createElement;

  function FixedChatConversationView(props) {
    return h(React.Fragment, null, props.renderSlot('conversation.session', { view: 'chat' }));
  }

  function EmbeddedConversationPanel({ sessionId, useSession, useConversation, useSessions, renderFactorySlot }) {
    const session = useSession((value) => value);
    const conversation = useConversation((value) => value);
    const active = conversation.activeTargets.size > 0
      || (!session.blank && !session.awaitingFirstTurn)
      || session.running;
    const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank';
    const summaryBlank = useSessions((state) => state.byId[sessionId]?.blank);
    const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true;
    const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true);
    const phase = settling ? 'settling' : hero ? 'hero' : 'active';
    return renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
      slots: { views: FixedChatConversationView },
    });
  }

  function SideChatResourceBody({ address, useResource, SessionProvider, renderSlot, onNewFork, forking, forkInfo, showInherited }) {
    const resource = useResource(address);
    const [historyState, setHistoryState] = React.useState(() => ({
      inheritedTurns: [],
      hasNewTurns: false,
      running: false,
      pendingCount: 0,
    }));

    const reference = resource?.value?.reference;
    const binding = reference?.binding;
    const sideSessionId = reference?.sessionId || null;

    React.useEffect(() => {
      if (!binding) return undefined;
      const sync = () => {
        const entries = binding.eventSource?.getSnapshot?.()?.entries ?? [];
        const analysis = analyzeSideChatHistory(entries, forkInfo);
        const snap = binding.session?.getSnapshot?.();
        const running = Boolean(snap?.running);
        const pendingCount = Array.isArray(snap?.pendingSubmissions) ? snap.pendingSubmissions.length : 0;
        setHistoryState({
          inheritedTurns: analysis.inheritedTurns,
          hasNewTurns: analysis.hasNewTurns,
          running,
          pendingCount,
        });
      };
      sync();
      const unsubEvents = binding.eventSource?.subscribe?.(sync) || (() => {});
      const unsubSession = binding.session?.subscribe?.(sync) || (() => {});
      return () => {
        unsubEvents();
        unsubSession();
      };
    }, [binding, forkInfo?.forkAtSeq]);

    if (resource?.error) {
      return h('div', { className: 'dsh-side-empty' },
        h('div', { className: 'dsh-side-empty-title' }, translate('sideChat.loadError')),
        h('div', { className: 'dsh-side-error' }, String(resource.error?.message || resource.error)),
        h('button', {
          type: 'button',
          className: 'dsh-side-btn dsh-side-btn--primary',
          disabled: forking,
          onClick: onNewFork,
        }, forking ? translate('sideChat.forking') : translate('sideChat.startFork')));
    }
    if (!resource || !resource.value || !reference) {
      return h('div', { className: 'dsh-side-empty' },
        h('div', { className: 'dsh-side-empty-desc' }, translate('sideChat.loading')));
    }

    const hideInherited = !showInherited && historyState.inheritedTurns.length > 0;
    const showCodexHero = !showInherited
      && !historyState.hasNewTurns
      && !historyState.running
      && historyState.pendingCount === 0;

    const scopedCss = hideInherited && sideSessionId
      ? historyState.inheritedTurns
        .map((t) => `[data-dsh-side-session-id="${sideSessionId}"] [data-chat-turn="${t}"] { display: none !important; }`)
        .concat([`[data-dsh-side-session-id="${sideSessionId}"] [data-chat-history] { display: none !important; }`])
        .join('\n')
      : '';

    return h(React.Fragment, null,
      scopedCss ? h('style', { 'data-dsh-side-inherited': sideSessionId }, scopedCss) : null,
      showCodexHero
        ? h('div', { className: 'dsh-side-codex-hero', 'aria-hidden': 'true' },
          h('div', { className: 'dsh-side-codex-hero-icon' },
            h('svg', { viewBox: '0 0 24 24', width: 26, height: 26, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
              h('path', { d: 'M12 20c4.4 0 8-3.2 8-7.2S16.4 5.6 12 5.6 4 8.8 4 12.8c0 1.6.6 3.1 1.6 4.3L4.4 20l3.3-.8c1.3.5 2.8.8 4.3.8Z' }),
              h('line', { x1: 12, y1: 9.8, x2: 12, y2: 15.8 }),
              h('line', { x1: 9, y1: 12.8, x2: 15, y2: 12.8 }))),
          h('div', { className: 'dsh-side-codex-hero-title' }, translate('sideChat.heroTitle')),
          h('div', { className: 'dsh-side-codex-hero-desc' }, translate('sideChat.heroDesc')))
        : null,
      h(SessionProvider, { session: reference },
        renderSlot(EMBEDDED_CONVERSATION_SLOT, {})));
  }

  function SideChatTab({ sessionId: hostSessionId, useResource, useTabInfo, SessionProvider, renderSlot }) {
    const { tab } = useTabInfo();
    const parsed = parseSideChatAddress(tab.contentId);
    const [tick, setTick] = React.useState(0);
    const [forking, setForking] = React.useState(false);
    const [showInherited, setShowInherited] = React.useState(false);
    const [error, setError] = React.useState('');

    const targetSessionId = parsed?.sideSessionId || null;
    const parentSessionId = parsed?.parentSessionId || hostSessionId || ctx.sidebarRight?.mounted?.getSnapshot?.() || null;

    React.useEffect(() => {
      const unsub = controller.subscribe(() => setTick((v) => v + 1));
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      if (parentSessionId) void controller.refresh(parentSessionId);
      if (targetSessionId) void controller.refresh(targetSessionId);
      return () => {
        unsub();
        unsubLocale();
      };
    }, [parentSessionId, targetSessionId]);

    const localeLang = resolveActiveLocaleCode(ctx);
    const parentBundle = parentSessionId ? controller.getBundle(parentSessionId) : null;
    const childBundle = targetSessionId ? controller.getBundle(targetSessionId) : null;
    const sideChats = parentSessionId ? controller.listLiveSideChats(parentSessionId) : (childBundle?.sideChats || []);
    const forkInfo = childBundle?.forkInfo || (parentBundle?.sideChats || []).find((item) => item.sideSessionId === targetSessionId) || (parsed ? {
      sideSessionId: parsed.sideSessionId,
      parentSessionId: parsed.parentSessionId,
      forkAtSeq: parsed.forkAtSeq,
      forkMode: 'completed-turn',
    } : null);

    void tick;

    const handleNewFork = async (replaceCurrent = false) => {
      if (!parentSessionId || forking) return;
      setForking(true);
      setError('');
      try {
        await controller.forkAndOpenSideChat(parentSessionId, {
          forceNew: true,
          ...(replaceCurrent ? { replaceTab: tab.id } : {}),
        });
      } catch (err) {
        setError(`${translate('sideChat.forkError')}: ${String(err?.message || err)}`);
      } finally {
        setForking(false);
      }
    };

    const handleSwitchSideChat = (record) => {
      const addr = buildSideChatAddress({
        sideSessionId: record.sideSessionId,
        parentSessionId: record.parentSessionId,
        forkAtSeq: record.forkAtSeq,
      });
      ctx.sidebarRight.openResource(addr, { kind: SIDE_CHAT_KIND, replaceTab: tab.id });
    };

    const uiWorkspace = controller.uiWorkspace || (typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : null);
    const handleOpenInMain = () => {
      if (!targetSessionId) return;
      void controller.promoteSideChat(targetSessionId);
      try { ctx.sidebarRight?.closeTab?.(tab.id); } catch { /* ignore */ }
      if (uiWorkspace && typeof uiWorkspace.openSession === 'function') {
        uiWorkspace.openSession(targetSessionId);
      }
    };

    // After Desktop restart, Host purges old ephemeral side chats; auto-close stale restored tabs cleanly.
    React.useEffect(() => {
      if (!targetSessionId || !controller.globalHydrated) return;
      if (controller.isPromotedSideChat(targetSessionId)) return;
      if (!controller.isKnownSideChat(targetSessionId)) {
        try { ctx.sidebarRight?.closeTab?.(tab.id); } catch { /* ignore */ }
      }
    }, [targetSessionId, tab.id, tick]);

    if (!parsed) {
      const hasExisting = sideChats.length > 0;
      return h('div', { className: 'dsh-side-chat-root', 'data-dsh-side-ui': 'side-chat-launcher' },
        h('div', { className: 'dsh-side-empty' },
          h('div', { className: 'dsh-side-empty-title' },
            hasExisting ? translate('sideChat.launcherTitle') : translate('sideChat.emptyTitle')),
          h('div', { className: 'dsh-side-empty-desc' },
            hasExisting ? translate('sideChat.launcherDesc') : translate('sideChat.emptyDesc')),
          error ? h('div', { className: 'dsh-side-error', role: 'alert' }, error) : null,
          h('button', {
            type: 'button',
            className: 'dsh-side-btn dsh-side-btn--primary',
            disabled: forking || !parentSessionId,
            onClick: () => { void handleNewFork(true); },
          }, forking ? translate('sideChat.forking') : translate('sideChat.startFork')),
          hasExisting
            ? h('div', { className: 'dsh-side-thread-row', style: { justifyContent: 'center', marginTop: '8px', flexWrap: 'wrap' } },
              sideChats.map((item) => h('button', {
                key: item.sideSessionId,
                type: 'button',
                className: 'dsh-side-thread-chip',
                onClick: () => handleSwitchSideChat(item),
              }, item.title || item.sideSessionId)))
            : null));
    }

    const summaryText = buildForkContextSummary(forkInfo, localeLang);

    return h('div', {
      className: 'dsh-side-chat-root',
      'data-sidebar-chat': '',
      'data-dsh-side-chat': '',
      'data-dsh-side-session-id': targetSessionId || '',
    },
    h('div', { className: 'dsh-side-minimal-bar', 'data-dsh-side-ui': 'context-bar' },
      sideChats.length > 1
        ? h('div', { className: 'dsh-side-thread-row', 'aria-label': translate('sideChat.switchThread') },
          sideChats.map((item) => h('button', {
            key: item.sideSessionId,
            type: 'button',
            className: 'dsh-side-thread-chip',
            'aria-pressed': String(item.sideSessionId === targetSessionId),
            'data-active': String(item.sideSessionId === targetSessionId),
            onClick: () => {
              if (item.sideSessionId !== targetSessionId) handleSwitchSideChat(item);
            },
          }, item.title || translate('sideChat.tabTitle'))))
        : h('span', { className: 'dsh-side-minimal-status', title: summaryText },
          h('span', { className: 'dsh-side-lineage-dot', 'aria-hidden': 'true' }),
          h('span', null, summaryText)),
      h('div', { className: 'dsh-side-context-actions' },
        h('button', {
          type: 'button',
          className: 'dsh-side-mini-btn',
          onClick: () => setShowInherited((prev) => !prev),
        }, showInherited ? translate('sideChat.hideContext') : translate('sideChat.showContext')),
        h('button', {
          type: 'button',
          className: 'dsh-side-mini-btn',
          title: translate('sideChat.newForkTooltip'),
          disabled: forking || !parentSessionId,
          onClick: () => { void handleNewFork(false); },
        }, forking ? '…' : `+ ${translate('sideChat.newFork')}`),
        uiWorkspace
          ? h('button', {
            type: 'button',
            className: 'dsh-side-mini-btn',
            title: translate('sideChat.openInMainTooltip'),
            onClick: handleOpenInMain,
          }, translate('sideChat.openInMain'))
          : null)),
    error ? h('div', { className: 'dsh-side-error', role: 'alert', style: { padding: '4px 12px' } }, error) : null,
    h('div', { className: 'dsh-side-chat-body' },
      h(SideChatResourceBody, {
        address: tab.contentId,
        useResource,
        SessionProvider,
        renderSlot,
        forking,
        forkInfo,
        showInherited,
        onNewFork: () => { void handleNewFork(true); },
      })));
  }

  return { SideChatTab, EmbeddedConversationPanel };
}
