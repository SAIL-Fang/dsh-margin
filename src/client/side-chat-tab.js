import {
  SIDE_CHAT_KIND,
  buildSideChatAddress,
  parseSideChatAddress,
} from '../shared/constants.js';
import { analyzeSideChatHistory, buildForkContextSummary } from '../shared/fork-context.js';
import { resolveActiveLocaleCode } from './api-client.js';

export const EMBEDDED_CONVERSATION_SLOT = 'dsh-side.chat.conversation';

function useNoopSnapshot(selector) {
  return selector(null);
}

const ignoreWorkspacePick = () => Promise.resolve();

export function extractFinalizedSideReplyText(chatSnapshot, messageId, fallbackDividerSeq = -1) {
  if (!chatSnapshot || !chatSnapshot.nodes || !messageId) return '';
  let dividerSeq = typeof fallbackDividerSeq === 'number' && Number.isFinite(fallbackDividerSeq)
    ? fallbackDividerSeq
    : -1;
  let closing = null;
  const values = typeof chatSnapshot.nodes.values === 'function'
    ? chatSnapshot.nodes.values()
    : Object.values(chatSnapshot.nodes);
  for (const node of values) {
    if (!node) continue;
    if (node.kind === 'inherited-history' && typeof node.anchorSeq === 'number') {
      dividerSeq = Math.max(dividerSeq, node.anchorSeq);
      continue;
    }
    if (node.kind !== 'turn-tail') continue;
    const candidate = node.data?.closing;
    if (candidate?.finalNode?.messageId === messageId) {
      closing = candidate;
    }
  }
  if (!closing || typeof closing.finalNode?.seq !== 'number' || closing.finalNode.seq <= dividerSeq) {
    return '';
  }
  const blocks = Array.isArray(closing.blocks) ? closing.blocks : [];
  return blocks
    .filter((block) => block && block.kind === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
    .trim();
}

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
    return renderFactorySlot('conversation.content', {
      variant: 'embedded',
      phase,
      hero,
      onWorkspaceSelected: ignoreWorkspacePick,
    }, {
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

    const hiddenRewoundTurns = sideSessionId ? controller.getHiddenTurns(sideSessionId) : [];
    const cssLines = [];
    if (hideInherited && sideSessionId) {
      for (const t of historyState.inheritedTurns) {
        cssLines.push(`[data-dsh-side-session-id="${sideSessionId}"] [data-chat-turn="${t}"] { display: none !important; }`);
      }
      cssLines.push(
        `[data-dsh-side-session-id="${sideSessionId}"] [data-chat-history] { display: none !important; }`,
        `[data-dsh-side-session-id="${sideSessionId}"] [data-chat-flow-kind="inherited-history"] { display: none !important; }`,
      );
    }
    if (sideSessionId && hiddenRewoundTurns.length > 0) {
      for (const t of hiddenRewoundTurns) {
        cssLines.push(`[data-dsh-side-session-id="${sideSessionId}"] [data-chat-turn="${t}"] { display: none !important; }`);
      }
    }
    const scopedCss = cssLines.join('\n');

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

    // After Desktop restart, Host purges old ephemeral side chats; auto-close stale restored tabs cleanly.
    React.useEffect(() => {
      if (!targetSessionId || !controller.globalHydrated) return;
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
        }, forking ? '…' : `+ ${translate('sideChat.newFork')}`))),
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

  function SideChatTabTitle({ useTabInfo, useSessions, useSessionStatus }) {
    const { tab } = useTabInfo();
    const parsed = parseSideChatAddress(tab?.contentId);
    const targetId = parsed?.sideSessionId || null;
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

    const sessionsHook = typeof useSessions === 'function' ? useSessions : useNoopSnapshot;
    const statusHook = typeof useSessionStatus === 'function' ? useSessionStatus : useNoopSnapshot;

    const summary = sessionsHook((state) => (targetId && state?.byId ? state.byId[targetId] : null));
    const status = statusHook((statuses) => (targetId && typeof statuses?.get === 'function' ? statuses.get(targetId) : null));

    const running = status?.running === true || summary?.running === true;
    const waiting = status?.pendingInteraction !== undefined && status?.pendingInteraction !== null;
    const failed = status?.completionFailed === true;
    const stateKind = waiting ? 'warn' : running ? 'ongoing' : failed ? 'error' : 'idle';

    const bundleTitle = targetId ? controller.getBundle(targetId)?.forkInfo?.title : '';
    const displayTitle = bundleTitle || summary?.displayTitle || summary?.title || translate('sideChat.tabTitle');

    let indicatorEl;
    if (stateKind === 'ongoing') {
      indicatorEl = h('span', { className: 'dsh-side-tab-spinner', 'aria-hidden': 'true' });
    } else if (stateKind === 'warn' || stateKind === 'error') {
      indicatorEl = h('span', {
        className: `dsh-side-tab-dot dsh-side-tab-dot--${stateKind}`,
        'aria-hidden': 'true',
      });
    } else {
      indicatorEl = h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.45,
        className: 'dsh-side-tab-glyph',
        'aria-hidden': 'true',
      },
      h('rect', { x: 1.75, y: 2.25, width: 12.5, height: 11.5, rx: 2.2 }),
      h('line', { x1: 9.5, y1: 2.25, x2: 9.5, y2: 13.75 }));
    }

    return h('span', { className: 'dsh-side-tab-title', 'data-side-state': stateKind },
      h('span', { className: 'dsh-side-tab-indicator' }, indicatorEl),
      h('span', { className: 'dsh-side-tab-title-text' }, displayTitle));
  }

  function SideChatInsertToMainAction({ sessionId, messageId, useSessions, useWorkspaces, useChat }) {
    const [tick, setTick] = React.useState(0);
    const [inserted, setInserted] = React.useState(false);
    const timerRef = React.useRef(null);

    React.useEffect(() => {
      const unsub = controller.subscribe(() => setTick((v) => v + 1));
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      return () => {
        unsub();
        unsubLocale();
        if (timerRef.current) clearTimeout(timerRef.current);
      };
    }, []);

    void tick;

    const sessionsHook = typeof useSessions === 'function' ? useSessions : useNoopSnapshot;
    const workspacesHook = typeof useWorkspaces === 'function' ? useWorkspaces : useNoopSnapshot;
    const chatHook = typeof useChat === 'function' ? useChat : useNoopSnapshot;

    const parentId = sessionsHook((list) => {
      const isKnown = controller.isKnownSideChat(sessionId);
      const summary = list?.byId?.[sessionId];
      if (!isKnown && summary?.origin !== 'side') return null;
      const pid = controller.resolveParentSessionId(sessionId)
        || (summary?.origin === 'side' ? summary.parentId : null);
      if (!pid) return null;
      if (list?.byId && !list.byId[pid]) return null;
      return pid;
    });

    const eligible = workspacesHook((ws) => {
      if (!parentId) return false;
      const archived = ws?.archivedSessionIds;
      return !Array.isArray(archived) || !archived.includes(parentId);
    });

    const forkAtSeq = sessionId ? controller.getBundle(sessionId)?.forkInfo?.forkAtSeq : null;
    const fallbackDivider = typeof forkAtSeq === 'number' && Number.isFinite(forkAtSeq) ? forkAtSeq : -1;
    const replyText = chatHook((snapshot) => (
      eligible ? extractFinalizedSideReplyText(snapshot, messageId, fallbackDivider) : ''
    ));

    const handleClick = React.useCallback(async () => {
      if (!replyText) return;
      const ok = await controller.insertSideReplyIntoMain(sessionId, replyText);
      if (!ok) return;
      setInserted(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setInserted(false);
      }, 1500);
    }, [sessionId, replyText]);

    if (!eligible || !replyText) return null;

    const label = inserted ? translate('sideChat.insertedToMain') : translate('sideChat.insertToMain');
    return h('button', {
      type: 'button',
      className: `dsh-side-assistant-insert-btn${inserted ? ' dsh-side-assistant-insert-btn--done' : ''}`,
      'data-dsh-side-ui': 'insert-to-main',
      title: label,
      'aria-label': label,
      onClick: () => { void handleClick(); },
    },
    inserted
      ? h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      }, h('path', { d: 'M3.5 8.5L6.5 11.5L12.5 4.8' }))
      : h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M6.5 4.5L3 8l3.5 3.5' }),
      h('path', { d: 'M3.2 8H10a3 3 0 0 1 3 3v1' })));
  }

  return { SideChatTab, EmbeddedConversationPanel, SideChatTabTitle, SideChatInsertToMainAction };
}
