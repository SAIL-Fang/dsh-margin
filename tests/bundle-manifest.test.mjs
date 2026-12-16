import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

test('DSH bundle manifest, locales, icon, and single-image detail docs satisfy DSH contract', () => {
  assert.equal(pkg.name, '@sail-fang/dsh-margin');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.exports['.'], './index.js');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  // The patch row must resolve the same package name the loader is keyed by.
  const patch = readFileSync(path.join(rootDir, 'cordis.patch.yml'), 'utf8');
  assert.match(patch, /name:\s*"?@sail-fang\/dsh-margin"?/);
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.ok(Array.isArray(pkg.dsh?.client?.inject) && pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-sidebar-right'));

  for (const [localeFile, expectedDetail] of [
    ['locale/en.json', 'docs/DETAIL.md'],
    ['locale/zh.json', 'docs/DETAIL.zh.md'],
  ]) {
    const loc = JSON.parse(readFileSync(path.join(rootDir, localeFile), 'utf8'));
    assert.ok(loc.meta?.title && loc.meta.title.length > 0);
    assert.ok(loc.meta?.description && loc.meta.description.length > 20);
    assert.equal(loc.meta?.detail, expectedDetail);
    const detailText = readFileSync(path.join(rootDir, loc.meta.detail), 'utf8').trim();
    assert.match(detailText, /!\[[^\]]+\]\(\.\.\/assets\/screenshots\/01-inline-annotations\.png\)/);
  }

  const iconStat = statSync(path.join(rootDir, 'icon.svg'));
  assert.ok(iconStat.size > 100 && iconStat.size < 256 * 1024);
  const storeIconStat = statSync(path.join(rootDir, 'assets/icon-180.png'));
  assert.ok(storeIconStat.size > 1000 && storeIconStat.size < 256 * 1024);
  const screenshots = JSON.parse(readFileSync(path.join(rootDir, 'screenshots.json'), 'utf8'));
  assert.ok(Array.isArray(screenshots) && screenshots.length >= 1 && screenshots.length <= 8);
  for (const rel of screenshots) {
    assert.equal(typeof rel, 'string');
    assert.ok(!rel.startsWith('/') && !rel.includes('..'));
    const shotStat = statSync(path.join(rootDir, rel));
    assert.ok(shotStat.size > 10 * 1024);
  }
});

test('client.js loads cleanly in __ModuleLoader__, registers all tabs/slots/resources, and disposes cleanly', async () => {
  const clientCode = readFileSync(path.join(rootDir, 'client.js'), 'utf8');
  assert.doesNotMatch(clientCode, /@deepseek-ai\/dsh-client-ui-primitives/);

  let loadedModule = null;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          loadedModule = entry;
        },
      },
      localStorage: {
        getItem: () => null,
        setItem: () => {},
      },
    },
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    console,
  };

  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' });
  assert.ok(loadedModule, 'client.js must call window.__ModuleLoader__.load');
  assert.equal(loadedModule.id, pkg.name);

  const fakeReact = {
    createElement: (...args) => ({ $$args: args }),
    Fragment: Symbol('Fragment'),
    memo: (fn) => fn,
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (init) => ({ current: init }),
  };

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact;
    if (id === 'react-dom') return { createPortal: (node) => node };
    throw new Error(`Unexpected browser require("${id}")`);
  });

  assert.equal(plugin.name, pkg.name);
  assert.ok(Array.isArray(plugin.inject));

  const registeredTabs = [];
  const registeredSlots = [];
  const registeredResources = [];
  const registeredDocumentPreviews = [];
  const registeredShortcuts = [];
  const registeredCommands = [];
  const retainCalls = [];
  const disposers = [];

  const mockCtx = {
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    inject(deps, cb) {
      if (deps.includes('conversation')) {
        cb({ conversation: { input: { requestDraftInitialization: () => 'applied' } }, effect: () => () => {} });
      }
      if (deps.includes('uiWorkspace')) {
        cb({ uiWorkspace: { openSession: () => {} }, effect: () => () => {} });
      }
      if (deps.includes('resources') && deps.includes('sidebarRightTabs')) {
        cb(mockCtx);
      }
      if (deps.includes('uiConversation')) {
        cb({
          slots: mockCtx.slots,
          uiConversation: { userText: { register: () => () => {} } },
          effect: mockCtx.effect,
        });
      }
      if (deps.includes('documentPreviews')) {
        cb({
          slots: mockCtx.slots,
          documentPreviews: {
            register(def) {
              registeredDocumentPreviews.push(def);
              return () => {};
            },
          },
          effect: mockCtx.effect,
        });
      }
      if (deps.includes('shortcuts')) {
        cb({
          shortcuts: {
            register(def) {
              registeredShortcuts.push(def);
              return () => {};
            },
          },
          effect: mockCtx.effect,
        });
      }
      if (deps.includes('commandUi')) {
        cb({
          commandUi: {
            register(def) {
              registeredCommands.push(def);
              return () => {};
            },
          },
          effect: mockCtx.effect,
        });
      }
    },
    locale: {
      register: () => () => {},
      bind: () => (k) => k,
      getLocale: () => ({ active: 'en' }),
      subscribe: () => () => {},
    },
    sessions: {
      list: { getSnapshot: () => ({ byId: {}, ids: [] }) },
      retain: (id, opts) => {
        retainCalls.push({ id, opts });
        return { release: () => {}, ready: Promise.resolve({}) };
      },
      binding: () => undefined,
    },
    sidebarRight: {
      mounted: { getSnapshot: () => null, subscribe: () => () => {} },
      openResource: () => {},
      openTab: () => {},
    },
    sidebarRightTabs: {
      register(def) {
        registeredTabs.push(def);
        return () => {};
      },
    },
    resources: {
      register(provider) {
        registeredResources.push(provider);
        return () => {};
      },
    },
    slots: {
      inject(_name, cb) {
        return cb();
      },
      register(meta, component) {
        registeredSlots.push({ meta, component });
        return () => {};
      },
    },
  };

  plugin.apply(mockCtx);

  assert.deepEqual(
    registeredTabs.map((t) => t.id),
    ['dsh-margin/chat', 'dsh-margin/annotations'],
  );
  assert.equal(registeredResources.length, 1);
  assert.equal(registeredResources[0].protocol, 'dsh-side-chat');
  assert.equal(registeredDocumentPreviews.length, 0);
  assert.equal(registeredSlots.length, 15);
  assert.ok(registeredSlots.some((s) => s.meta.name === 'conversation.chat.node' && s.meta.key === 'user' && s.meta.priority === -10));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'conversation.user.text.node' && s.meta.key === 'dshSideNotes'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'conversation.chat.text-interaction' && s.meta.key === 'quote' && s.meta.priority === -10));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'conversation.input.dock' && s.meta.id === 'dsh-margin-prompt-suggestions'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'conversation.input.dock' && s.meta.id === 'dsh-side-composer-notes'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'settings.general.group.interaction.item' && s.meta.id === 'dsh-margin-prompt-suggestions'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'sidebar.right.tab.document' && s.meta.key === '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/html' && s.meta.priority === -10));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'sidebar.right.tab.document.actions' && s.meta.id === 'dsh-side-doc-annotate'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'shell.overlay'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'conversation.session.header.utilities'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'sidebar.right.pane.tab' && s.meta.key === 'dsh-margin/chat'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'sidebar.right.pane.tab.title' && s.meta.key === 'dsh-margin/chat'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'sidebar.right.pane.tab' && s.meta.key === 'dsh-margin/annotations'));
  assert.ok(registeredSlots.some((s) => s.meta.name === 'conversation.chat.assistant-actions' && s.meta.id === 'dsh-margin-insert-to-main'));
  assert.equal(registeredShortcuts.length, 1);
  assert.equal(registeredShortcuts[0].id, 'dsh-margin.sidechat.open');
  assert.equal(registeredCommands.length, 1);
  assert.equal(registeredCommands[0].name, 'side');
  assert.equal(registeredTabs[0].title(''), 'Side chat');

  // Verify side-chat resource provider requests the `conversation` facet required by DSH 0.3.0+
  const ac = new AbortController();
  const iter = registeredResources[0].open('dsh-resource://dsh-side-chat/session/side-test-1?parent=main-1', {
    signal: ac.signal,
  });
  const firstYield = await iter.next();
  assert.equal(firstYield.value?.ok, true);
  assert.equal(retainCalls.length, 1);
  assert.equal(retainCalls[0].id, 'side-test-1');
  assert.equal(retainCalls[0].opts?.facets?.conversation, true);
  ac.abort();
  await iter.next();

  // Clean teardown
  for (const dispose of disposers) dispose();
});
