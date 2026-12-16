import {
  ANNOTATIONS_KIND,
  ANNOTATIONS_TAB_ID,
  LOCALE_NS,
  PLUGIN_PACKAGE_NAME,
  SIDE_CHAT_ADDRESS_PREFIX,
  SIDE_CHAT_KIND,
  SIDE_CHAT_PROTOCOL,
  SIDE_CHAT_TAB_ID,
  parseSideChatAddress,
} from '../shared/constants.js';
import { CLIENT_LOCALES } from '../shared/locales.js';
import { DSH_SIDE_STYLES } from './styles.js';
import { SideClientController, resolveActiveLocaleCode } from './api-client.js';
import { HighlightManager } from './highlight-manager.js';
import { createSelectionOverlay } from './selection-overlay.js';
import { EMBEDDED_CONVERSATION_SLOT, createSideChatComponents } from './side-chat-tab.js';
import { createAnnotationsTab } from './annotations-tab.js';
import { createHeaderActions } from './header-actions.js';
import { createComposerNotesDock } from './composer-dock.js';
import { createSentNotesUserText } from './sent-notes-node.js';
import { createEditableUserMessageNodeView } from './editable-user-node.js';
import { createPromptSuggestionsComponents } from './prompt-suggestions.js';
import { createSlotBoundary } from './error-boundary.js';
import { createAnnotatableHtmlBody, parseSessionFileResourceAddress } from './html-preview.js';
import { createDocumentAnnotateAction } from './document-annotate.js';
import { HTML_ANNOTATE_PREVIEW_ID } from '../shared/visual-annotation.js';
import { matchAttachedAnnotationsBlock } from '../shared/review-formatter.js';

function waitForAbort(signal) {
  if (!signal || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

export function createClientPlugin(React, ReactDOM = null) {
  const h = React.createElement;

  function SideChatGuideIcon() {
    return h('svg', {
      viewBox: '0 0 20 20', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': 'true',
    },
    h('rect', { x: 2.5, y: 3, width: 15, height: 14, rx: 3 }),
    h('line', { x1: 11.5, y1: 3, x2: 11.5, y2: 17 }),
    h('line', { x1: 5.5, y1: 8, x2: 9, y2: 8 }),
    h('line', { x1: 5.5, y1: 11.5, x2: 8.2, y2: 11.5 }));
  }

  function AnnotationsGuideIcon() {
    return h('svg', {
      viewBox: '0 0 20 20', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, 'aria-hidden': 'true',
    },
    h('path', { d: 'M3.5 4.5h13a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5H8l-4 3v-3H3.5A1.5 1.5 0 0 1 2 13.5V6a1.5 1.5 0 0 1 1.5-1.5Z' }),
    h('line', { x1: 6.5, y1: 8.5, x2: 13.5, y2: 8.5 }),
    h('line', { x1: 6.5, y1: 11.5, x2: 11, y2: 11.5 }));
  }

  function apply(ctx) {
    ctx.effect(() => {
      if (typeof ctx.locale?.register === 'function') {
        return ctx.locale.register(LOCALE_NS, CLIENT_LOCALES);
      }
      return () => {};
    }, 'dsh-side: locales');

    const boundT = typeof ctx.locale?.bind === 'function' ? ctx.locale.bind(LOCALE_NS) : null;
    const translate = (key) => {
      if (boundT) {
        const val = boundT(key);
        if (val && val !== key) return val;
      }
      const lang = resolveActiveLocaleCode(ctx);
      return CLIENT_LOCALES[lang]?.[key] || CLIENT_LOCALES.en[key] || key;
    };

    ctx.effect(() => {
      if (typeof document === 'undefined') return () => {};
      const styleEl = document.createElement('style');
      styleEl.setAttribute('data-dsh-side-styles', '1');
      styleEl.setAttribute('data-plugin', 'dsh-margin');
      styleEl.textContent = DSH_SIDE_STYLES;
      document.head.appendChild(styleEl);
      return () => { styleEl.remove(); };
    }, 'dsh-side: styles');

    const controller = new SideClientController(ctx);
    const highlights = new HighlightManager();
    ctx.effect(() => {
      let sidebarHideStyle = null;
      const syncSidebarHide = () => {
        if (typeof document === 'undefined' || !document.head) return;
        const activeId = ctx.sidebarRight?.mounted?.getSnapshot?.() || null;
        const byId = ctx.sessions?.list?.getSnapshot?.()?.byId || {};
        const rules = [];
        for (const sideId of controller.getAllSideChatIds()) {
          // Native origin:'side' sessions on DSH >=0.3.0 are already hidden by the workspace tree.
          if (byId[sideId]?.origin === 'side') continue;
          if (sideId && sideId !== activeId) {
            rules.push(`[data-sidebar-list-area] [data-row-key="session:${sideId}"] { display: none !important; }`);
          }
        }
        if (rules.length > 0) {
          if (!sidebarHideStyle || !sidebarHideStyle.isConnected) {
            sidebarHideStyle = document.querySelector('style[data-dsh-side-sidebar-hide="1"]');
            if (!sidebarHideStyle) {
              sidebarHideStyle = document.createElement('style');
              sidebarHideStyle.setAttribute('data-dsh-side-sidebar-hide', '1');
              sidebarHideStyle.setAttribute('data-plugin', 'dsh-margin');
              document.head.appendChild(sidebarHideStyle);
            }
          }
          sidebarHideStyle.textContent = rules.join('\n');
        } else if (sidebarHideStyle) {
          sidebarHideStyle.textContent = '';
        }
      };
      syncSidebarHide();
      const unsubCtrl = controller.subscribe(syncSidebarHide);
      const unsubMounted = typeof ctx.sidebarRight?.mounted?.subscribe === 'function'
        ? ctx.sidebarRight.mounted.subscribe(syncSidebarHide)
        : () => {};
      // Hydrate all sideChatIds across every workspace immediately on startup.
      void controller.refresh('__global__').then(syncSidebarHide).catch(() => {});
      return () => {
        unsubCtrl();
        unsubMounted();
        try { sidebarHideStyle?.remove(); } catch { /* ignore */ }
        highlights.clear();
        controller.dispose();
      };
    }, 'dsh-side: controller');

    const {
      SideChatTab,
      EmbeddedConversationPanel,
      SideChatTabTitle,
      SideChatInsertToMainAction,
    } = createSideChatComponents(React, {
      ctx, controller, translate,
    });
    const AnnotationsTab = createAnnotationsTab(React, {
      ctx, controller, highlights, translate,
    });
    const HeaderSideActions = createHeaderActions(React, {
      ctx, controller, translate,
    });
    const SelectionOverlay = createSelectionOverlay(React, {
      ctx, controller, highlights, translate,
    });
    const ComposerNotesDock = createComposerNotesDock(React, ReactDOM, {
      ctx, controller, highlights, translate,
    });
    const SentNotesUserText = createSentNotesUserText(React, ReactDOM, {
      translate,
    });
    const EditableUserMessageNodeView = createEditableUserMessageNodeView(React, {
      ctx, controller, translate, ReactDOM,
    });
    const {
      PromptSuggestionsBar,
      PromptSuggestionsSettingsRow,
    } = createPromptSuggestionsComponents(React, ReactDOM, {
      ctx, controller, translate,
    });
    const AnnotatableHtmlBody = createAnnotatableHtmlBody(React, {
      translate,
    });
    const DocumentAnnotateAction = createDocumentAnnotateAction(React, ReactDOM, {
      ctx, controller, translate,
    });
    const guardSlot = createSlotBoundary(React);

    const fallbackNativeUserContent = (props) => {
      const renderFactorySlot = props?.renderFactorySlot;
      if (typeof renderFactorySlot !== 'function') return null;
      const blocks = Array.isArray(props?.node?.data?.content) ? props.node.data.content : [];
      const texts = [];
      const attachments = [];
      const extraBlocks = [];
      for (const b of blocks) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text);
        else if (b.type === 'image' && b.attachment !== undefined) attachments.push({ type: 'image', image: { attachment: b.attachment } });
        else if (b.type === 'file' && b.attachment !== undefined) attachments.push({ type: 'file', file: b.attachment });
        else extraBlocks.push(b);
      }
      return renderFactorySlot('conversation.chat.user.content', {
        content: { text: texts.join(''), attachments, extraBlocks },
        loadImage: props.loadImage,
        facts: {},
        interactive: true,
      });
    };

    const SafeSideChatTab = guardSlot(SideChatTab, { slotName: 'sidebar.side-chat' });
    const SafeEmbeddedConversationPanel = guardSlot(EmbeddedConversationPanel, { slotName: 'sidebar.side-chat-conversation' });
    const SafeAnnotationsTab = guardSlot(AnnotationsTab, { slotName: 'sidebar.annotations' });
    const SafeHeaderSideActions = guardSlot(HeaderSideActions, { slotName: 'header.utilities' });
    const SafeSelectionOverlay = guardSlot(SelectionOverlay, { slotName: 'shell.selection-overlay' });
    const SafeComposerNotesDock = guardSlot(ComposerNotesDock, { slotName: 'input.composer-notes' });
    const SafeSentNotesUserText = guardSlot(SentNotesUserText, { slotName: 'user.text.sent-notes' });
    const SafeEditableUserMessageNodeView = guardSlot(EditableUserMessageNodeView, {
      slotName: 'chat.node.user',
      getResetKey: (p) => `${p?.sessionId || ''}:${p?.node?.key || ''}`,
      fallback: fallbackNativeUserContent,
    });
    const SafePromptSuggestionsBar = guardSlot(PromptSuggestionsBar, { slotName: 'input.prompt-suggestions' });
    const SafePromptSuggestionsSettingsRow = guardSlot(PromptSuggestionsSettingsRow, { slotName: 'settings.prompt-suggestions' });
    const SafeAnnotatableHtmlBody = guardSlot(AnnotatableHtmlBody, { slotName: 'document.html-preview' });
    const SafeDocumentAnnotateAction = guardSlot(DocumentAnnotateAction, { slotName: 'document.annotate-action' });
    const SafeSideChatInsertToMainAction = guardSlot(SideChatInsertToMainAction, { slotName: 'assistant.insert-to-main' });

    const wireOptional = (deps, fn) => {
      if (typeof ctx.inject === 'function') {
        ctx.inject(deps, fn);
      } else {
        fn(ctx);
      }
    };

    wireOptional(['slots', 'uiConversation'], (scope) => {
      const notesUserTextRule = {
        id: 'dshSideNotes',
        order: -20,
        match(text, from) {
          const hit = matchAttachedAnnotationsBlock(text, from);
          if (!hit) return undefined;
          return { id: 'dshSideNotes', start: hit.start, end: hit.end, data: hit.data };
        },
      };
      scope.effect(() => scope.uiConversation.userText.register(notesUserTextRule), 'dsh-side: userText rule');
      scope.slots.inject('conversation.user.text.node', () => scope.slots.register({
        name: 'conversation.user.text.node',
        key: 'dshSideNotes',
        priority: 50,
      }, SafeSentNotesUserText));
    });

    wireOptional(['conversation'], (scope) => {
      controller.setConversation(scope.conversation);
      const restoreSend = controller.installSendInterceptor(scope.conversation);
      scope.effect(() => () => {
        restoreSend();
        controller.setConversation(null);
      }, 'dsh-side: conversation service');
    });

    wireOptional(['uiWorkspace'], (scope) => {
      controller.setUiWorkspace(scope.uiWorkspace);
      scope.effect(() => () => controller.setUiWorkspace(null), 'dsh-side: workspace service');
    });

    wireOptional(['fileUpload'], (scope) => {
      controller.setFileUpload(scope.fileUpload);
      scope.effect(() => () => controller.setFileUpload(null), 'dsh-side: fileUpload service');
    });

    if (typeof ctx.sidebarRight?.registerCloseHandler === 'function') {
      ctx.effect(() => ctx.sidebarRight.registerCloseHandler(SIDE_CHAT_KIND, (_sessionId, tab) => {
        const parsed = parseSideChatAddress(tab?.contentId);
        if (!parsed?.sideSessionId) return;
        void controller.discardSideChat(parsed.sideSessionId).catch(() => {});
      }), 'dsh-side: side-chat close handler');
    }

    wireOptional(['slots', 'resources', 'sidebarRightTabs'], (scope) => {
      scope.effect(() => scope.resources.register({
        protocol: SIDE_CHAT_PROTOCOL,
        async *open(resourceAddress, { signal }) {
          const parsed = parseSideChatAddress(resourceAddress);
          if (!parsed) throw new Error(`dsh-side: invalid side chat resource "${resourceAddress}"`);
          if (signal?.aborted) return;
          const reference = ctx.sessions.retain(parsed.sideSessionId, {
            source: 'dshSide',
            facets: { conversation: true },
            signal,
          });
          try {
            yield { ok: true, value: { parsed, reference } };
            await waitForAbort(signal);
          } finally {
            reference.release();
          }
        },
      }), 'dsh-side: chat resource provider');

      scope.effect(() => scope.sidebarRightTabs.register({
        id: SIDE_CHAT_TAB_ID,
        kind: SIDE_CHAT_KIND,
        multiple: true,
        keepMounted: true,
        patterns: [`${SIDE_CHAT_ADDRESS_PREFIX}**`],
        priority: 'extension',
        canOpen: (address) => parseSideChatAddress(address) !== undefined,
        title: (address) => {
          const parsed = parseSideChatAddress(address);
          if (!parsed) return translate('sideChat.tabTitle');
          const bundle = controller.getBundle(parsed.sideSessionId);
          if (bundle?.forkInfo?.title) return bundle.forkInfo.title;
          const summary = ctx.sessions.list.getSnapshot()?.byId?.[parsed.sideSessionId];
          return summary?.title || translate('sideChat.tabTitle');
        },
        guide: [{
          id: 'side-chat',
          order: 15,
          title: () => translate('guide.sideChatTitle'),
          description: () => translate('guide.sideChatDesc'),
          icon: SideChatGuideIcon,
        }],
      }), 'dsh-side: side-chat tab type');

      scope.effect(() => scope.sidebarRightTabs.register({
        id: ANNOTATIONS_TAB_ID,
        kind: ANNOTATIONS_KIND,
        keepMounted: false,
        priority: 'extension',
        title: () => translate('annotations.tabTitle'),
        guide: [{
          id: 'annotations',
          order: 16,
          title: () => translate('guide.annotationsTitle'),
          description: () => translate('guide.annotationsDesc'),
          icon: AnnotationsGuideIcon,
        }],
      }), 'dsh-side: annotations tab type');

      scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
        name: 'sidebar.right.pane.tab',
        key: SIDE_CHAT_TAB_ID,
        locale: LOCALE_NS,
        children: { [EMBEDDED_CONVERSATION_SLOT]: { kind: 'single', scope: 'session' } },
      }, SafeSideChatTab));

      scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
        name: 'sidebar.right.pane.tab.title',
        key: SIDE_CHAT_TAB_ID,
        locale: LOCALE_NS,
      }, SideChatTabTitle));

      scope.slots.inject(EMBEDDED_CONVERSATION_SLOT, () => scope.slots.register({
        name: EMBEDDED_CONVERSATION_SLOT,
      }, SafeEmbeddedConversationPanel));

      scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
        name: 'sidebar.right.pane.tab',
        key: ANNOTATIONS_TAB_ID,
        locale: LOCALE_NS,
      }, SafeAnnotationsTab));
    });

    wireOptional(['shortcuts'], (scope) => {
      if (typeof scope.shortcuts?.register !== 'function') return;
      const defaultShortcut = { code: 'KeyS', modifiers: ['primary', 'alt'] };
      scope.effect(() => scope.shortcuts.register({
        id: 'dsh-margin.sidechat.open',
        label: () => translate('sideChat.shortcutLabel'),
        aliases: ['side chat', 'sidechat', 'margin', '侧边聊天', '侧边对话'],
        regions: ['page', 'editable', 'terminal'],
        modals: [],
        defaults: {
          'desktop:macos': defaultShortcut,
          'desktop:windows': defaultShortcut,
          'desktop:linux': defaultShortcut,
          'web:macos': defaultShortcut,
          'web:windows': defaultShortcut,
        },
        resolve: ({ target: element } = {}) => {
          const cmdTarget = typeof ctx.sidebarRight?.commandTarget === 'function'
            ? ctx.sidebarRight.commandTarget(element || null)
            : null;
          const sid = cmdTarget?.sessionId || ctx.sidebarRight?.mounted?.getSnapshot?.() || null;
          if (!sid) {
            return { status: 'blocked', reason: translate('sideChat.noActiveSession') };
          }
          return {
            status: 'handled',
            run: () => { void controller.openOrForkSideChat(sid).catch(() => {}); },
          };
        },
      }), 'dsh-side: shortcut');
    });

    wireOptional(['commandUi'], (scope) => {
      if (typeof scope.commandUi?.register !== 'function') return;
      scope.effect(() => scope.commandUi.register({
        name: 'side',
        label: () => translate('header.sideChat'),
        description: () => translate('sideChat.commandDesc'),
        icon: SideChatGuideIcon,
        available: () => true,
        ui: {
          kind: 'action',
          run: (session) => {
            const sid = session?.sessionId || ctx.sidebarRight?.mounted?.getSnapshot?.() || null;
            if (sid) void controller.openOrForkSideChat(sid).catch(() => {});
          },
        },
      }), 'dsh-side: /side command');
    });

    ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
      name: 'conversation.chat.assistant-actions',
      id: 'dsh-margin-insert-to-main',
      order: 30,
      locale: LOCALE_NS,
    }, SafeSideChatInsertToMainAction));

    function SuppressNativeQuote({ sessionId, inputActions }) {
      React.useEffect(() => controller.registerInputActions(sessionId, inputActions), [sessionId, inputActions]);
      return null;
    }

    ctx.slots.inject('conversation.chat.text-interaction', () => ctx.slots.register({
      name: 'conversation.chat.text-interaction',
      key: 'quote',
      priority: -10,
    }, SuppressNativeQuote));

    ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
      name: 'conversation.chat.node',
      key: 'user',
      priority: -10,
      locale: LOCALE_NS,
    }, SafeEditableUserMessageNodeView));

    ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
      name: 'conversation.session.header.utilities',
      id: 'dsh-side-header-utilities',
      order: 15,
      locale: LOCALE_NS,
    }, SafeHeaderSideActions));

    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'dsh-margin-prompt-suggestions',
      order: 95,
      locale: LOCALE_NS,
    }, SafePromptSuggestionsBar));

    ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
      name: 'conversation.input.dock',
      id: 'dsh-side-composer-notes',
      order: 99,
      locale: LOCALE_NS,
    }, SafeComposerNotesDock));

    ctx.slots.inject('settings.general.group.interaction.item', () => ctx.slots.register({
      name: 'settings.general.group.interaction.item',
      id: 'dsh-margin-prompt-suggestions',
      order: 35,
      locale: LOCALE_NS,
    }, SafePromptSuggestionsSettingsRow));

    ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
      name: 'sidebar.right.tab.document',
      key: HTML_ANNOTATE_PREVIEW_ID,
      priority: -10,
      locale: LOCALE_NS,
      inject: () => ({
        readRelated: (address, relativePath, signal) => {
          const parsed = parseSessionFileResourceAddress(address);
          const remoteSvc = typeof ctx.get === 'function' ? ctx.get('remote') : ctx.remote;
          const wsFiles = remoteSvc?.workspaceFiles;
          if (!parsed || typeof wsFiles?.readBytes !== 'function') {
            return Promise.resolve({ ok: false });
          }
          return wsFiles.readBytes(parsed.sessionId, relativePath, { baseFile: parsed.path }, signal);
        },
      }),
    }, SafeAnnotatableHtmlBody));

    ctx.slots.inject('sidebar.right.tab.document.actions', () => ctx.slots.register({
      name: 'sidebar.right.tab.document.actions',
      id: 'dsh-side-doc-annotate',
      order: 10,
      locale: LOCALE_NS,
    }, SafeDocumentAnnotateAction));

    ctx.slots.inject('shell.overlay', () => ctx.slots.register({
      name: 'shell.overlay',
      id: 'dsh-side-selection-overlay',
      order: 40,
      locale: LOCALE_NS,
    }, SafeSelectionOverlay));
  }

  return {
    name: PLUGIN_PACKAGE_NAME,
    inject: ['slots', 'locale', 'sessions', 'sidebarRight'],
    apply,
  };
}
