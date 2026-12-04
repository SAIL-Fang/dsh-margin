import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { apply, purgeEphemeralSideChatsOnBoot } from '../index.js';
import { API_PATH } from '../src/shared/constants.js';

function createMockHostContext() {
  let registeredRoute = null;
  let registeredTool = null;
  const disposers = [];

  const archivedIds = [];
  const scope = {
    connection: {
      fetch: {
        register(def) {
          registeredRoute = def;
          return () => { registeredRoute = null; };
        },
      },
    },
    tools: {
      register(def) {
        registeredTool = def;
        return () => { registeredTool = null; };
      },
    },
    workspaceRegistry: {
      async archiveSession(id) {
        archivedIds.push(id);
      },
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
  };

  const ctx = {
    workspaceRegistry: scope.workspaceRegistry,
    get(key) { return scope[key]; },
    inject(deps, cb) {
      if (deps.includes('workspaceRegistry')) return; // tested explicitly below
      cb(scope);
    },
    getRoute: () => registeredRoute,
    getTool: () => registeredTool,
    getArchivedIds: () => archivedIds,
    disposeAll: () => {
      for (const d of disposers) d();
    },
  };
  return ctx;
}

test('Host HTTP API and dsh_side_notes agent tool share identical SideStore state and parity', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-int-'));
  const storagePath = path.join(dir, 'store.json');
  const ctx = createMockHostContext();

  try {
    const store = apply(ctx, { storagePath });
    const route = ctx.getRoute();
    const tool = ctx.getTool();
    assert.ok(route, 'HTTP route should be registered');
    assert.equal(route.path, API_PATH);
    assert.deepEqual(route.methods, ['GET', 'POST']);
    assert.ok(tool, 'dsh_side_notes tool should be registered');
    assert.equal(tool.name, 'dsh_side_notes');

    // 1. Add annotation via HTTP POST (UI path)
    const addRes = await route.fetch(new Request(`http://localhost${API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'annotation.add',
        sessionId: 'main-s1',
        selectedText: 'retryCount = 3',
        comment: '改成指数退避更稳妥',
        tag: 'fix',
      }),
    }));
    assert.equal(addRes.status, 200);
    const added = await addRes.json();
    assert.equal(added.ok, true);
    const annId = added.data.id;

    // 2. Link forked side chat via HTTP POST
    const linkRes = await route.fetch(new Request(`http://localhost${API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'sidechat.link',
        sideSessionId: 'side-s1',
        parentSessionId: 'main-s1',
        parentTitle: 'API 重试策略',
        forkAtSeq: 12,
        inheritedEventCount: 13,
        inheritedTurnCount: 2,
        snippet: 'retryCount = 3',
        annotationId: annId,
      }),
    }));
    assert.equal(linkRes.status, 200);

    // 3. Agent inside side-s1 calls dsh_side_notes(list_annotations) -> inherits main-s1 annotation + forkInfo!
    const toolList = await tool.execute(
      { action: 'list_annotations' },
      { agent: { session: { id: 'side-s1' } } },
    );
    assert.equal(toolList.ok, true);
    assert.equal(toolList.forkInfo.parentSessionId, 'main-s1');
    assert.equal(toolList.forkInfo.inheritedTurnCount, 2);
    assert.equal(toolList.parentAnnotations.length, 1);
    assert.equal(toolList.parentAnnotations[0].id, annId);

    // 4. Agent resolves the annotation via dsh_side_notes
    const toolResolve = await tool.execute(
      { action: 'resolve_annotation', annotation_id: annId },
      { agent: { session: { id: 'main-s1' } } },
    );
    assert.equal(toolResolve.ok, true);
    assert.equal(toolResolve.annotation.status, 'resolved');

    // 5. UI GET sees the resolved status immediately
    const getRes = await route.fetch(new Request(`http://localhost${API_PATH}?sessionId=main-s1`, { method: 'GET' }));
    assert.equal(getRes.status, 200);
    const bundle = await getRes.json();
    assert.equal(bundle.data.annotations[0].status, 'resolved');

    // 5b. Promote side-s1 (kept unarchived), link side-s2 & discard via API, link side-s3 & purge on boot
    const promoteRes = await route.fetch(new Request(`http://localhost${API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sidechat.promote', sideSessionId: 'side-s1' }),
    }));
    assert.equal(promoteRes.status, 200);
    assert.deepEqual(ctx.getArchivedIds(), []);

    await route.fetch(new Request(`http://localhost${API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sidechat.link', sideSessionId: 'side-s2', parentSessionId: 'main-s1' }),
    }));
    const discardRes = await route.fetch(new Request(`http://localhost${API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sidechat.discard', sideSessionId: 'side-s2' }),
    }));
    assert.equal(discardRes.status, 200);
    assert.deepEqual(ctx.getArchivedIds(), ['side-s2']);

    await route.fetch(new Request(`http://localhost${API_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sidechat.link', sideSessionId: 'side-s3', parentSessionId: 'main-s1' }),
    }));
    const purgedOnBoot = await purgeEphemeralSideChatsOnBoot(ctx, store);
    assert.deepEqual(purgedOnBoot, ['side-s3']);
    assert.deepEqual(ctx.getArchivedIds(), ['side-s2', 'side-s3']);
    assert.deepEqual(await store.listAllSideChats(), []);

    // 6. Error handling checks
    const badAction = await route.fetch(new Request(`http://localhost${API_PATH}`, {
      method: 'POST',
      body: JSON.stringify({ action: 'unknown.op' }),
    }));
    assert.equal(badAction.status, 400);

    const badMethod = await route.fetch(new Request(`http://localhost${API_PATH}`, { method: 'DELETE' }));
    assert.equal(badMethod.status, 405);

    ctx.disposeAll();
    assert.equal(ctx.getRoute(), null);
    assert.equal(ctx.getTool(), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
