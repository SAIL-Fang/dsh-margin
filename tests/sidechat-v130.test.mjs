import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SideStore } from '../src/host/side-store.js';
import {
  SIDECHAT_POLICY_SECTION_NAME,
  SIDECHAT_POLICY_TEXT,
  SIDECHAT_RETIREMENT_TEXT,
  forkSideChatSession,
  registerSideChatSystemPrompt,
  sanitizeSideChatSession,
} from '../src/host/sidechat-policy.js';
import { createHttpApiHandler } from '../src/host/http-api.js';
import { purgeEphemeralSideChatsOnBoot } from '../index.js';
import { SideClientController } from '../src/client/api-client.js';
import { extractFinalizedSideReplyText } from '../src/client/side-chat-tab.js';
import { isSelectionRangeExcluded, normalizeSelectionRange } from '../src/client/selection-overlay.js';

test('registerSideChatSystemPrompt injects read-only policy for native origin:side and legacy SideStore side chats', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-policy-'));
  const store = new SideStore({ storagePath: path.join(dir, 'store.json') });
  try {
    await store.linkSideChat({ sideSessionId: 'legacy-side-1', parentSessionId: 'main-1' });

    let registeredSection = null;
    let assembleListener = null;
    const ctx = {
      systemPrompt: {
        getSectionOrder: (name) => (name === 'PLAN_POLICY' ? 400 : 100),
        section: (def) => {
          registeredSection = def;
          return () => { registeredSection = null; };
        },
      },
      on: (event, fn) => {
        if (event === 'system-prompt/assemble') assembleListener = fn;
        return () => { assembleListener = null; };
      },
    };

    const dispose = registerSideChatSystemPrompt(ctx, store);
    assert.ok(registeredSection);
    assert.equal(registeredSection.name, SIDECHAT_POLICY_SECTION_NAME);
    assert.equal(registeredSection.order, 402);

    // Native 0.3.0+ origin:'side' session
    assert.equal(
      registeredSection.text({ session: { id: 'native-side-1', header: { origin: 'side' } } }),
      SIDECHAT_POLICY_TEXT,
    );
    // Legacy 0.2.x SideStore-tracked side session
    assert.equal(
      registeredSection.text({ session: { id: 'legacy-side-1', header: {} } }),
      SIDECHAT_POLICY_TEXT,
    );
    // Normal main session gets empty text and retirement notice during assembly
    assert.equal(
      registeredSection.text({ session: { id: 'main-1', header: {} } }),
      '',
    );

    const assembly = {
      sections: [{ name: SIDECHAT_POLICY_SECTION_NAME, text: '', replacement: '' }],
    };
    await assembleListener(assembly, {}, () => 'ok');
    assert.equal(assembly.sections[0].replacement, SIDECHAT_RETIREMENT_TEXT);

    dispose();
    assert.equal(registeredSection, null);
    assert.equal(assembleListener, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('sanitizeSideChatSession clears inherited inbox, unfinished todos, plan mode, and active goal', async () => {
  let inboxCleared = false;
  const appended = [];
  const fakeSession = {
    id: 'side-9',
    snapshotEvents: () => [
      { type: 'todo/write', data: { todos: [{ content: 'old', status: 'in_progress' }] } },
    ],
    append: (type, data) => { appended.push({ type, data }); },
  };
  const ctx = {
    agents: {
      get: (id) => (id === 'side-9' ? {
        session: fakeSession,
        inbox: { clear: () => { inboxCleared = true; } },
      } : null),
    },
    sessionProjections: {
      getProjections: () => ({
        values: {
          todos: [{ content: 'old', status: 'pending' }],
          plan: { active: true, pending: false },
          goal: { goal: { id: 'goal-1', revision: 3 }, updatedAt: 1000 },
        },
      }),
    },
  };

  const res = await sanitizeSideChatSession(ctx, 'side-9');
  assert.equal(inboxCleared, true);
  assert.equal(res.sanitized, true);
  assert.deepEqual(res.cleared, { inbox: true, todos: true, plan: true, goal: true });
  assert.equal(appended.length, 3);
  assert.deepEqual(appended[0], { type: 'todo/write', data: { todos: [] } });
  assert.deepEqual(appended[1], { type: 'plan/mode', data: { active: false } });
  assert.equal(appended[2].type, 'goal/change');
  assert.equal(appended[2].data.operation, 'clear');
  assert.deepEqual(appended[2].data.cleared, { id: 'goal-1', revision: 4 });
});

test('SideClientController._forkSideSession uses origin:side and degrades gracefully on older DSH', async () => {
  const forkCalls = [];
  let rejectOrigin = false;
  const ctx = {
    sessions: {
      fork: async (opts) => {
        forkCalls.push(opts);
        if (rejectOrigin && 'origin' in opts) {
          throw new Error('gateway/bad-request: unrecognized key "origin"');
        }
        return 'side-new-1';
      },
      list: { getSnapshot: () => ({ byId: {} }) },
    },
  };

  const ctrl = new SideClientController(ctx);
  const first = await ctrl._forkSideSession({ sessionId: 'main-1', increaseTitle: false });
  assert.equal(first, 'side-new-1');
  assert.equal(forkCalls[0].origin, 'side');
  assert.equal(ctrl.supportsNativeSideOrigin, true);

  // Simulate older DSH rejecting origin
  rejectOrigin = true;
  const second = await ctrl._forkSideSession({ sessionId: 'main-1', increaseTitle: false });
  assert.equal(second, 'side-new-1');
  assert.equal(forkCalls.length, 3);
  assert.equal(forkCalls[1].origin, 'side');
  assert.equal('origin' in forkCalls[2], false);
  assert.equal(ctrl.supportsNativeSideOrigin, false);

  // Subsequent calls skip origin directly without an extra failing RPC
  await ctrl._forkSideSession({ sessionId: 'main-1', increaseTitle: false });
  assert.equal(forkCalls.length, 4);
  assert.equal('origin' in forkCalls[3], false);
});

test('forkSideChatSession creates durable origin:side child via Host sessionController.forkSession and Client prefers it', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-fork-'));
  const store = new SideStore({ storagePath: path.join(dir, 'store.json') });
  try {
    const received = [];
    const fakeCtx = {
      get(key) {
        if (key === 'sessionController') {
          return {
            async forkSession(sessionId, plan) {
              const chosen = await plan({ header: { id: sessionId, origin: undefined } });
              received.push({ sessionId, chosen });
              if (chosen.cut.kind === 'exact' && chosen.cut.seq === 999) {
                const err = new Error('session/fork-unavailable: no completed turn');
                err.code = 'session/fork-unavailable';
                throw err;
              }
              return { sessionId: 'side-native-040' };
            },
          };
        }
        return undefined;
      },
    };

    const handler = createHttpApiHandler(store, {
      forkSideChat: (payload) => forkSideChatSession(fakeCtx, payload),
    });

    // 1. Default completed-turn fork writes origin:'side' + parentSession
    const res = await handler(new Request('http://localhost/api/dsh-side', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sidechat.fork', sessionId: 'main-42' }),
    }));
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, true);
    assert.equal(json.data.sessionId, 'side-native-040');
    assert.equal(json.data.origin, 'side');
    assert.deepEqual(received[0], {
      sessionId: 'main-42',
      chosen: {
        cut: { kind: 'latest-completed-turn' },
        meta: { origin: 'side', parentSession: 'main-42' },
      },
    });

    // 2. Exact atSeq cut forwards { kind: 'exact', seq } and propagates FORK_UNAVAILABLE as 409
    const res409 = await handler(new Request('http://localhost/api/dsh-side', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sidechat.fork', sessionId: 'main-42', atSeq: 999 }),
    }));
    assert.equal(res409.status, 409);
    const errJson = await res409.json();
    assert.equal(errJson.error.code, 'FORK_UNAVAILABLE');

    // 3. Client _forkSideSession calls Host sidechat.fork first and never calls client sessions.fork when Host succeeds
    let clientForkCalls = 0;
    const ctrl = new SideClientController({
      sessions: {
        fork: async () => { clientForkCalls += 1; return 'client-fallback'; },
        list: { getSnapshot: () => ({ byId: {} }) },
      },
    });
    const posted = [];
    ctrl._post = async (body) => {
      posted.push(body);
      return { sessionId: 'side-host-1', origin: 'side' };
    };
    const sid = await ctrl._forkSideSession({ sessionId: 'main-42', atSeq: 12, increaseTitle: false });
    assert.equal(sid, 'side-host-1');
    assert.equal(clientForkCalls, 0);
    assert.deepEqual(posted, [{ action: 'sidechat.fork', sessionId: 'main-42', atSeq: 12 }]);

    // 4. When Host lacks forkSession (501 HOST_FORK_UNAVAILABLE), Client caches fallback cleanly
    ctrl._post = async () => {
      const err = new Error('unavailable');
      err.status = 501;
      err.code = 'HOST_FORK_UNAVAILABLE';
      throw err;
    };
    const fallbackSid = await ctrl._forkSideSession({ sessionId: 'main-42', increaseTitle: false });
    assert.equal(fallbackSid, 'client-fallback');
    assert.equal(ctrl.supportsHostSideFork, false);
    assert.equal(clientForkCalls, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SideClientController.insertSideReplyIntoMain quotes into main composer and exits fullscreen', async () => {
  const quoted = [];
  let exitedFullscreen = false;
  const ctx = {
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: {
            'main-1': { id: 'main-1' },
            'side-1': { id: 'side-1', origin: 'side', parentId: 'main-1' },
          },
        }),
      },
      binding: (id) => (id === 'main-1' ? { ctx: { sessionId: 'main-1' } } : undefined),
    },
    workspaces: {
      list: { getSnapshot: () => ({ archivedSessionIds: [] }) },
    },
    sidebarRight: {
      mounted: { getSnapshot: () => 'main-1' },
      isFullscreen: () => true,
      exitFullscreen: () => { exitedFullscreen = true; },
    },
  };
  const ctrl = new SideClientController(ctx);
  ctrl.setConversation({
    input: {
      for: () => ({
        insertQuote: (text) => {
          quoted.push(text);
          return true;
        },
      }),
    },
  });

  const ok = await ctrl.insertSideReplyIntoMain('side-1', '  结论：用方案 A  ');
  assert.equal(ok, true);
  assert.deepEqual(quoted, ['结论：用方案 A']);
  assert.equal(exitedFullscreen, true);
});

test('extractFinalizedSideReplyText only returns post-fork assistant replies', () => {
  const snapshot = {
    nodes: new Map([
      ['n1', { kind: 'inherited-history', anchorSeq: 10 }],
      ['n2', {
        kind: 'turn-tail',
        data: {
          closing: {
            finalNode: { messageId: 'msg-old', seq: 8 },
            blocks: [{ kind: 'text', text: 'old inherited reply' }],
          },
        },
      }],
      ['n3', {
        kind: 'turn-tail',
        data: {
          closing: {
            finalNode: { messageId: 'msg-new', seq: 15 },
            blocks: [{ kind: 'text', text: 'fresh side answer' }],
          },
        },
      }],
    ]),
  };

  assert.equal(extractFinalizedSideReplyText(snapshot, 'msg-old'), '');
  assert.equal(extractFinalizedSideReplyText(snapshot, 'msg-new'), 'fresh side answer');
});

test('triple-click line selection ending at offset 0 of a following <button> is not excluded and clamps to source', () => {
  const buttonEl = {
    nodeType: 1,
    closest: (sel) => (sel.includes('button') ? buttonEl : null),
  };
  const paragraphEl = {
    nodeType: 1,
    closest: (sel) => (sel.includes('[data-text-interaction-source]') ? sourceEl : null),
  };
  const commentNode = {
    nodeType: 8,
    parentElement: null,
  };
  const sourceEl = {
    nodeType: 1,
    childNodes: [paragraphEl, commentNode],
    contains: (node) => node === textNode || node === paragraphEl || node === sourceEl,
    closest: (sel) => (sel.includes('[data-text-interaction-source]') ? sourceEl : null),
  };
  const textNode = {
    nodeType: 3,
    parentElement: paragraphEl,
  };

  const makeRange = (startContainer, startOffset, endContainer, endOffset, tailText = '') => ({
    startContainer,
    startOffset,
    endContainer,
    endOffset,
    collapsed: false,
    cloneRange() {
      return makeRange(this.startContainer, this.startOffset, this.endContainer, this.endOffset, tailText);
    },
    setStart(container, offset) {
      this.startContainer = container;
      this.startOffset = offset;
    },
    setEnd(container, offset) {
      this.endContainer = container;
      this.endOffset = offset;
    },
    toString() {
      return tailText;
    },
  });

  // Case 1: triple-click ends at offset 0 of a sibling <button> outside source with only whitespace tail
  const tripleRange = makeRange(textNode, 0, buttonEl, 0, '  \n');
  const normalized = normalizeSelectionRange(tripleRange);
  assert.equal(normalized.endContainer, sourceEl);
  assert.equal(normalized.endOffset, sourceEl.childNodes.length);
  assert.equal(isSelectionRangeExcluded(normalized), false);

  // Case 2: even without a source wrapper, ending at offset 0 of a <button> must not exclude the selection
  const rawAtZero = makeRange(textNode, 0, buttonEl, 0, 'non-empty');
  assert.equal(isSelectionRangeExcluded(rawAtZero), false);

  // Case 3: actually selecting text INSIDE a <button> (endOffset > 0) must still be excluded
  const insideButton = makeRange(textNode, 0, buttonEl, 1, '');
  assert.equal(isSelectionRangeExcluded(insideButton), true);

  // Case 4: DSH renders Markdown file links (`</> client.js`) as inline <button> inside <p> of a message source;
  // selecting or triple-clicking a line starting with a file link must NOT be excluded.
  const fileLinkBtn = {
    nodeType: 1,
    tagName: 'BUTTON',
    parentElement: paragraphEl,
    closest: (sel) => {
      if (sel.includes('button')) return fileLinkBtn;
      if (sel.includes('[data-text-interaction-source]')) return sourceEl;
      if (sel.includes('p,')) return paragraphEl;
      return null;
    },
  };
  const fileLinkText = { nodeType: 3, parentElement: fileLinkBtn };
  const fileLinkRange = makeRange(fileLinkText, 0, textNode, 10, '');
  assert.equal(isSelectionRangeExcluded(fileLinkRange), false);

  // Case 5: DSH renders clickable inline-code file mentions as <code><button>...</button></code>.
  const codeEl = { nodeType: 1, tagName: 'CODE', closest: () => null };
  const inlineCodeBtn = {
    nodeType: 1,
    tagName: 'BUTTON',
    parentElement: codeEl,
    closest: (sel) => (sel.includes('button') ? inlineCodeBtn : null),
  };
  const inlineCodeText = { nodeType: 3, parentElement: inlineCodeBtn };
  const inlineCodeRange = makeRange(inlineCodeText, 0, inlineCodeText, 9, '');
  assert.equal(isSelectionRangeExcluded(inlineCodeRange), false);
});

test('purgeEphemeralSideChatsOnBoot skips side chats that have a live agent and only purges stale ones', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-boot-purge-'));
  try {
    const store = new SideStore({ storagePath: path.join(dir, 'store.json') });
    await store.linkSideChat({ sideSessionId: 'side-live', parentSessionId: 'main-1', forkAtSeq: 10 });
    await store.linkSideChat({ sideSessionId: 'side-stale', parentSessionId: 'main-1', forkAtSeq: 10 });
    await store.recordHiddenTurns('side-live', [16]);

    const archived = [];
    const fakeCtx = {
      get(key) {
        if (key === 'agents') return { get: (id) => (id === 'side-live' ? { id: 'side-live' } : undefined) };
        if (key === 'workspaceRegistry') {
          return { archiveSession: async (id) => { archived.push(id); } };
        }
        return undefined;
      },
    };

    const purged = await purgeEphemeralSideChatsOnBoot(fakeCtx, store);
    assert.deepEqual(purged, ['side-stale']);
    assert.deepEqual(archived, ['side-stale']);
    assert.equal(store.isKnownSideChatSync('side-live'), true);
    assert.equal(store.isKnownSideChatSync('side-stale'), false);
    const bundle = await store.getSessionBundle('side-live');
    assert.deepEqual(bundle.hiddenTurns, [16]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
