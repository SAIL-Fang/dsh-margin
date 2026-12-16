import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { apply as applyHostPlugin } from '../index.js';
import { SideStore } from '../src/host/side-store.js';
import { SideClientController } from '../src/client/api-client.js';
import {
  createSlotBoundary,
  getPluginDiagnostics,
} from '../src/client/error-boundary.js';

function createFakeHostCtx({ liveAgents = new Set(), archived = [] } = {}) {
  const listeners = new Map();
  const disposers = [];
  const sections = [];
  const contexts = [];
  const ctx = {
    get(key) {
      if (key === 'agents') return { get: (id) => (liveAgents.has(id) ? { id } : undefined) };
      if (key === 'workspaceRegistry') {
        return { archiveSession: async (id) => { archived.push(id); } };
      }
      if (key === 'systemPrompt') return ctx.systemPrompt;
      return undefined;
    },
    on(event, fn) {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
      const off = () => {
        const cur = listeners.get(event) || [];
        const idx = cur.indexOf(fn);
        if (idx >= 0) cur.splice(idx, 1);
      };
      disposers.push(off);
      return off;
    },
    effect(fn) {
      const res = fn();
      if (typeof res === 'function') disposers.push(res);
    },
    inject(deps, fn) {
      fn(ctx);
    },
    connection: { fetch: { register: () => () => {} } },
    tools: { register: () => () => {} },
    workspaceRegistry: { archiveSession: async (id) => { archived.push(id); } },
    systemPrompt: {
      section(def) {
        sections.push(def);
        return () => {
          const i = sections.indexOf(def);
          if (i >= 0) sections.splice(i, 1);
        };
      },
      context(def) {
        contexts.push(def);
        return () => {
          const i = contexts.indexOf(def);
          if (i >= 0) contexts.splice(i, 1);
        };
      },
      getSectionOrder: () => 500,
      getContextOrder: () => 900,
    },
    disposeAll() {
      for (const fn of disposers.splice(0)) fn();
    },
    listeners,
    sections,
    contexts,
  };
  return ctx;
}

test('Host apply() HMR reload cycle never archives live side chats or wipes hiddenTurns', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-hmr-host-'));
  const storagePath = path.join(dir, 'store.json');
  try {
    // Seed an active side chat and rewound hidden turns on disk.
    const seed = new SideStore({ storagePath });
    await seed.linkSideChat({ sideSessionId: 'side-active-1', parentSessionId: 'main-1', forkAtSeq: 100 });
    await seed.recordHiddenTurns('side-active-1', [16]);
    await seed.flush();

    const archived = [];
    const liveAgents = new Set(['side-active-1']);

    // Simulate 2 consecutive Host plugin activations (e.g. cold boot / HMR reload).
    const ctx1 = createFakeHostCtx({ liveAgents, archived });
    const store1 = applyHostPlugin(ctx1, { storagePath });
    await store1.ensureLoaded();
    await new Promise((r) => setTimeout(r, 25));
    ctx1.disposeAll();

    const ctx2 = createFakeHostCtx({ liveAgents, archived });
    const store2 = applyHostPlugin(ctx2, { storagePath });
    await store2.ensureLoaded();
    await new Promise((r) => setTimeout(r, 25));

    assert.deepEqual(archived, [], 'live side chat must never be archived across HMR reloads');
    const bundle = await store2.getSessionBundle('side-active-1');
    assert.deepEqual(bundle.hiddenTurns, [16], 'hiddenTurns must survive HMR reload');
    assert.equal(store2.isKnownSideChatSync('side-active-1'), true);
    assert.equal(ctx2.sections.length, 2, 'sidechat + prompt-suggestions sections registered cleanly');
    ctx2.disposeAll();
    assert.equal(ctx2.sections.length, 0, 'all systemPrompt sections dispose cleanly');
    assert.equal(ctx2.contexts.length, 0, 'all systemPrompt contexts dispose cleanly');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Client sendSession interceptor remains idempotent across multiple HMR reload cycles', async () => {
  const sentTexts = [];
  const convService = {
    async sendSession(session, text) {
      sentTexts.push(text);
      return { kind: 'success' };
    },
  };
  const fakeCtx = {
    get: (k) => (k === 'conversation' ? convService : undefined),
    sessions: { binding: () => ({ session: { sessionId: 's-hmr' } }) },
  };

  // Cycle 1 -> dispose -> Cycle 2 -> out-of-order Cycle 3.
  const c1 = new SideClientController(fakeCtx);
  const off1 = c1.installSendInterceptor(convService);
  off1();
  c1.dispose();

  const c2 = new SideClientController(fakeCtx);
  c2.installSendInterceptor(convService);
  const c3 = new SideClientController(fakeCtx);
  const off3 = c3.installSendInterceptor(convService);
  c3._post = async () => ({ ok: true });
  c3._setBundle('s-hmr', {
    sessionId: 's-hmr',
    annotations: [{ id: 'a1', sessionId: 's-hmr', status: 'open', selectedText: '测试片段', comment: '请优化', tag: 'comment', anchor: {} }],
    parentAnnotations: [],
    sideChats: [],
    forkInfo: null,
    hiddenTurns: [],
  });

  await convService.sendSession({ sessionId: 's-hmr' }, '帮我看一下', [], 'queue');
  assert.equal(sentTexts.length, 1);
  const startMarkers = sentTexts[0].match(/<!-- dsh-side-notes:start -->/g) || [];
  assert.equal(startMarkers.length, 1, 'annotation block must attach exactly once even across stacked HMR cycles');

  off3();
  c2.dispose();
  c3.dispose();
});

test('PluginErrorBoundary isolates slot crashes, records diagnostics, renders native fallback, and resets on key change', () => {
  class MiniComponent {
    constructor(props) {
      this.props = props;
      this.state = {};
    }
  }
  const fakeReact = {
    Component: MiniComponent,
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
  };

  const guardSlot = createSlotBoundary(fakeReact);
  const BrokenSlot = () => { throw new Error('simulated slot boom'); };
  const GuardedWithFallback = guardSlot(BrokenSlot, {
    slotName: 'test.chat.user',
    getResetKey: (p) => p.sessionId,
    fallback: (p) => ({ kind: 'native-user-fallback', sid: p.sessionId }),
  });

  const el = GuardedWithFallback({ sessionId: 's1' });
  const BoundaryClass = el.type;
  const instance = new BoundaryClass({ ...el.props, children: el.children[0] });

  // Normal render returns wrapped child.
  assert.equal(instance.render().type, BrokenSlot);

  // Simulate React catching an error during render.
  const boom = new Error('unexpected DSH node shape');
  instance.state = { ...instance.state, ...BoundaryClass.getDerivedStateFromError(boom) };
  instance.componentDidCatch(boom);

  const fallbackOut = instance.render();
  assert.deepEqual(fallbackOut, { kind: 'native-user-fallback', sid: 's1' });

  const diags = getPluginDiagnostics();
  assert.ok(diags.some((d) => d.slot === 'test.chat.user' && d.message.includes('unexpected DSH node shape')));

  // Switching sessionId resets the boundary so the next session recovers cleanly.
  const resetPatch = BoundaryClass.getDerivedStateFromProps({ ...el.props, resetKey: 's2' }, instance.state);
  assert.equal(resetPatch.error, null);
  assert.equal(resetPatch.resetKey, 's2');

  // Guard without fallback degrades silently to null.
  const GuardedSilent = guardSlot(BrokenSlot, { slotName: 'test.overlay' });
  const el2 = GuardedSilent({ sessionId: 's1' });
  const inst2 = new el2.type(el2.props);
  inst2.state = { ...inst2.state, ...el2.type.getDerivedStateFromError(boom) };
  assert.equal(inst2.render(), null);
});
