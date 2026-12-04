import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  REWIND_MARKER_TEXT,
  REWIND_SOURCE_KIND,
  computeRewindPlan,
  rewindSessionInPlace,
  stripRewindMarkersFromLlmOptions,
} from '../src/host/rewind.js';
import { purgeRewoundMem0Entries } from '../src/host/mem0-cleanup.js';
import { SideStore, SideStoreError } from '../src/host/side-store.js';

function buildSampleSession() {
  const events = [
    { seq: 0, type: 'system/message', surfaceOp: 'append', data: { message: { id: 'm0', role: 'system', content: [{ type: 'text', text: 'sys' }] } } },
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', surfaceOp: 'append', data: { id: 'm1', role: 'user', content: [{ type: 'text', text: 'hello' }] } },
    { seq: 3, type: 'assistant/message', surfaceOp: 'append', data: { message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'hi' }] } } },
    { seq: 4, type: 'turn/end', data: { turn: 1 } },
    { seq: 5, type: 'turn/start', data: { turn: 2 } },
    { seq: 6, type: 'user/message', surfaceOp: 'append', data: { id: 'm3', role: 'user', content: [{ type: 'text', text: 'wrong question' }] } },
    { seq: 7, type: 'assistant/message', surfaceOp: 'append', data: { message: { id: 'm4', role: 'assistant', content: [{ type: 'text', text: 'wrong answer' }] } } },
    { seq: 8, type: 'turn/end', data: { turn: 2 } },
    { seq: 9, type: 'turn/start', data: { turn: 3 } },
    { seq: 10, type: 'user/message', surfaceOp: 'append', data: { id: 'm5', role: 'user', content: [{ type: 'text', text: 'followup' }] } },
    { seq: 11, type: 'assistant/message', surfaceOp: 'append', data: { message: { id: 'm6', role: 'assistant', content: [{ type: 'text', text: 'followup reply' }] } } },
    { seq: 12, type: 'turn/end', data: { turn: 3 } },
  ];
  const surfaceNodes = [0, 2, 3, 6, 7, 10, 11];
  return { events, surfaceNodes };
}

test('computeRewindPlan targets edited turn through tail and protects system node 0', () => {
  const { events, surfaceNodes } = buildSampleSession();

  const plan = computeRewindPlan(events, surfaceNodes, { targetSeq: 6, targetTurn: 2 });
  assert.equal(plan.startSeq, 6);
  assert.equal(plan.endSeq, 11);
  assert.deepEqual(plan.shadowedSeqs, [6, 7, 10, 11]);
  assert.deepEqual(plan.droppedTurns, [2, 3]);

  // Fallback by targetTurn when targetSeq omitted
  const byTurn = computeRewindPlan(events, surfaceNodes, { targetTurn: 1 });
  assert.equal(byTurn.startSeq, 2);
  assert.deepEqual(byTurn.shadowedSeqs, [2, 3, 6, 7, 10, 11]);
  assert.deepEqual(byTurn.droppedTurns, [1, 2, 3]);

  // Protects system prompt at index 0
  assert.throws(
    () => computeRewindPlan(events, surfaceNodes, { targetSeq: 0 }),
    (err) => err instanceof SideStoreError && err.code === 'PROTECTED_SYSTEM_NODE',
  );
});

test('rewindSessionInPlace appends empty developer surfaceOp replace, persists hiddenTurns, and blocks busy sessions', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-rewind-'));
  const storagePath = path.join(dir, 'store.json');
  try {
    const store = new SideStore({ storagePath });
    const { events, surfaceNodes } = buildSampleSession();
    const appendedCalls = [];
    let running = false;

    const mockAgent = {
      get running() { return running; },
      runMaintenance: (fn) => fn(),
      session: {
        events,
        surface: { nodes: surfaceNodes },
        append(type, data, opts) {
          const seq = events.length;
          const record = { seq, type, data, ...opts };
          appendedCalls.push(record);
          events.push(record);
          return record;
        },
      },
    };

    const mockCtx = {
      get(key) {
        if (key === 'sessionController') {
          return {
            async resolveAgent(id) {
              return id === 'sess-1' ? { agent: mockAgent } : { error: new Error('not found') };
            },
          };
        }
        return undefined;
      },
    };

    // Busy session must be rejected cleanly
    running = true;
    await assert.rejects(
      () => rewindSessionInPlace(mockCtx, store, { sessionId: 'sess-1', targetSeq: 6, targetTurn: 2 }),
      (err) => err instanceof SideStoreError && err.code === 'SESSION_BUSY',
    );
    running = false;

    const res = await rewindSessionInPlace(mockCtx, store, { sessionId: 'sess-1', targetSeq: 6, targetTurn: 2 });
    assert.equal(res.startSeq, 6);
    assert.equal(res.endSeq, 11);
    assert.equal(res.shadowedCount, 4);
    assert.deepEqual(res.hiddenTurns, [2, 3]);

    assert.equal(appendedCalls.length, 1);
    assert.equal(appendedCalls[0].type, 'user/message');
    assert.equal(appendedCalls[0].data.role, 'user');
    assert.equal(appendedCalls[0].data.source.kind, REWIND_SOURCE_KIND);
    assert.equal(appendedCalls[0].data.content.length, 1);
    assert.deepEqual(appendedCalls[0].surfaceOp, { op: 'replace', startSeq: 6, endSeq: 11 });
    assert.deepEqual(appendedCalls[0].sourceEventSeqs, [6, 7, 10, 11]);

    // Verify llm/stream filter strips both new and legacy rewind markers before reaching the model
    const llmOptions = {
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'sys' }] },
        { role: 'user', source: { kind: REWIND_SOURCE_KIND }, content: [{ type: 'text', text: REWIND_MARKER_TEXT }] },
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: REWIND_MARKER_TEXT }] },
        { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'real edited question' }] },
      ],
    };
    assert.equal(stripRewindMarkersFromLlmOptions(llmOptions), true);
    assert.equal(llmOptions.messages.length, 2);
    assert.equal(llmOptions.messages[1].content[0].text, 'real edited question');

    // Verify hiddenTurns persists across SideStore restarts
    await store.flush();
    const store2 = new SideStore({ storagePath });
    const bundle = await store2.getSessionBundle('sess-1');
    assert.deepEqual(bundle.hiddenTurns, [2, 3]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('purgeRewoundMem0Entries deletes only unpinned memories and recent_messages from the rewound turn window', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-mem0-'));
  const dbPath = path.join(dir, 'memory.sqlite');
  try {
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE memories (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0,
        session_id TEXT
      );
      CREATE TABLE recent_messages (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        session_scope TEXT NOT NULL,
        role TEXT,
        content TEXT,
        created_at TEXT NOT NULL
      );
    `);

    const tBefore = Date.parse('2026-12-04T03:30:00.000Z');
    const tRewind = Date.parse('2026-12-04T03:38:00.000Z');
    const tAfter = Date.parse('2026-12-04T03:38:10.000Z');

    const insMem = db.prepare('INSERT INTO memories (id, text, metadata_json, created_at, pinned, session_id) VALUES (?, ?, ?, ?, ?, ?)');
    // Earlier turn in same session -> MUST KEEP
    insMem.run('m-earlier', 'earlier fact', JSON.stringify({ session_id: 'sess-A' }), new Date(tBefore).toISOString(), 0, null);
    // Rewound turn in same session -> MUST DELETE
    insMem.run('m-rewound', '暗号是我是DJ', JSON.stringify({ session_id: 'sess-A' }), new Date(tAfter).toISOString(), 0, null);
    // Unattributed global memory from mem0_add (no session_id in metadata_json, exact UUID in tool/result) -> MUST DELETE
    insMem.run('42c68cf2-2899-4753-ba21-716604468164', '用户和助手约定的暗号：1433223', JSON.stringify({ source: 'dsh', channel: 'dsh' }), new Date(tAfter).toISOString(), 0, null);
    // Unattributed global memory matching dropped turn text -> MUST DELETE
    insMem.run('m-global-overlap', '记住暗号1433223的测试', JSON.stringify({ source: 'dsh', channel: 'dsh' }), new Date(tAfter).toISOString(), 0, null);
    // Unrelated unattributed global memory at same time -> MUST KEEP
    insMem.run('m-global-unrelated', '用户喜欢喝美式咖啡', JSON.stringify({ source: 'dsh', channel: 'dsh' }), new Date(tAfter).toISOString(), 0, null);
    // Pinned memory in same session after rewind -> MUST KEEP
    insMem.run('m-pinned', 'pinned fact', JSON.stringify({ session_id: 'sess-A' }), new Date(tAfter).toISOString(), 1, null);
    // Other session after rewind -> MUST KEEP
    insMem.run('m-other', 'other session fact', JSON.stringify({ session_id: 'sess-B' }), new Date(tAfter).toISOString(), 0, null);

    const insRecent = db.prepare('INSERT INTO recent_messages (session_scope, role, content, created_at) VALUES (?, ?, ?, ?)');
    insRecent.run('agent_id=dsh&user_id=u1', 'user', 'keep earlier msg', new Date(tBefore).toISOString());
    insRecent.run('agent_id=dsh&user_id=u1', 'user', '记住暗号1433223', new Date(tAfter).toISOString());
    insRecent.run('agent_id=dsh&user_id=u1', 'assistant', '好的1433223', new Date(tAfter).toISOString());
    db.close();

    const events = [];
    events[6] = { seq: 6, time: tRewind, type: 'user/message', data: { content: [{ type: 'text', text: '记住暗号1433223' }] } };
    events[7] = { seq: 7, time: tAfter, type: 'tool/call', data: { callId: 'call-1', name: 'mem0_add', arguments: { content: '用户和助手约定的暗号：1433223' } } };
    events[8] = { seq: 8, time: tAfter, type: 'tool/result', data: { callId: 'call-1', message: { content: [{ type: 'text', text: 'Stored memory 42c68cf2-2899-4753-ba21-716604468164' }] } } };
    events[9] = { seq: 9, time: tAfter, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '好的1433223' }] } } };

    const result = await purgeRewoundMem0Entries({
      sessionId: 'sess-A',
      startSeq: 6,
      startTimeMs: tRewind,
      endTimeMs: tAfter,
      events,
      shadowedSeqs: [6, 9],
      dbPath,
    });

    assert.equal(result.deletedMemories, 3);
    assert.equal(result.deletedRecent, 2);

    // Missing memory.sqlite (user does not have dsh-mem0 installed) must cleanly no-op
    const missingRes = await purgeRewoundMem0Entries({
      sessionId: 'sess-A',
      startSeq: 6,
      startTimeMs: tRewind,
      endTimeMs: tAfter,
      events,
      shadowedSeqs: [6, 9],
      dbPath: path.join(dir, 'does-not-exist.sqlite'),
    });
    assert.equal(missingRes.skipped, true);
    assert.equal(missingRes.deletedMemories, 0);
    assert.equal(missingRes.deletedRecent, 0);

    const verify = new DatabaseSync(dbPath);
    const remainingIds = verify.prepare('SELECT id FROM memories ORDER BY id').all().map((r) => r.id);
    assert.deepEqual(remainingIds, ['m-earlier', 'm-global-unrelated', 'm-other', 'm-pinned']);
    const remainingRecent = verify.prepare('SELECT content FROM recent_messages').all().map((r) => r.content);
    assert.deepEqual(remainingRecent, ['keep earlier msg']);
    verify.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
