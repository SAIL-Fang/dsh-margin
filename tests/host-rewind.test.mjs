import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  REWIND_MARKER_TEXT,
  REWIND_SOURCE_KIND,
  REWIND_WORKSPACE_NOTE_SOURCE_KIND,
  computeRewindPlan,
  inspectRewindChanges,
  rewindSessionInPlace,
  stripRewindMarkersFromLlmOptions,
} from '../src/host/rewind.js';
import {
  MAX_WORKSPACE_NOTE_CHARS,
  extractRewoundWorkspaceChanges,
  formatRewindWorkspaceNote,
  isLikelyReadOnlyShellCommand,
} from '../src/host/rewind-changes.js';
import { createHttpApiHandler } from '../src/host/http-api.js';
import { SideClientController } from '../src/client/api-client.js';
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
    assert.deepEqual(appendedCalls[0].data.content, []);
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

    // DSH 0.4.0 deep-frozen llm/stream options must return false cleanly without throwing
    const frozenOpts = Object.freeze({
      messages: Object.freeze([
        Object.freeze({ role: 'user', source: Object.freeze({ kind: REWIND_SOURCE_KIND }), content: Object.freeze([]) }),
      ]),
    });
    assert.equal(stripRewindMarkersFromLlmOptions(frozenOpts), false);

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

test('isLikelyReadOnlyShellCommand distinguishes pure inspection from potentially mutating commands', () => {
  // Read-only commands
  assert.equal(isLikelyReadOnlyShellCommand('ls -la src/'), true);
  assert.equal(isLikelyReadOnlyShellCommand('git status && git diff --stat'), true);
  assert.equal(isLikelyReadOnlyShellCommand('cat package.json | grep version | head -n 5'), true);
  assert.equal(isLikelyReadOnlyShellCommand('sed "s/a/b/" src/foo.js'), true);
  assert.equal(isLikelyReadOnlyShellCommand('echo "a > b" 2>/dev/null'), true);
  assert.equal(isLikelyReadOnlyShellCommand('git -C /repo log -n 5 --oneline'), true);
  assert.equal(isLikelyReadOnlyShellCommand('find src -name "*.js"'), true);

  // Potentially mutating commands
  assert.equal(isLikelyReadOnlyShellCommand('rm -rf dist/'), false);
  assert.equal(isLikelyReadOnlyShellCommand('echo hello > out.txt'), false);
  assert.equal(isLikelyReadOnlyShellCommand('sed -i "" "s/a/b/g" src/foo.js'), false);
  assert.equal(isLikelyReadOnlyShellCommand('git status && rm temp.txt'), false);
  assert.equal(isLikelyReadOnlyShellCommand('git checkout -- src/foo.js'), false);
  assert.equal(isLikelyReadOnlyShellCommand('git branch -D old-branch'), false);
  assert.equal(isLikelyReadOnlyShellCommand('find . -name "*.tmp" -delete'), false);
  assert.equal(isLikelyReadOnlyShellCommand('npm run build'), false);
  assert.equal(isLikelyReadOnlyShellCommand('cat <<EOF\nhello\nEOF'), false);
});

test('extractRewoundWorkspaceChanges tracks edits, creates, interrupted calls, skips failed edits and read-only bash, and redacts secrets', () => {
  const cwd = '/workspace/demo';
  const events = [
    { seq: 0, type: 'system/message', surfaceOp: 'append', data: { message: { id: 'm0', role: 'system', content: [{ type: 'text', text: 'sys' }] } } },
    { seq: 1, type: 'turn/start', data: { turn: 1 } },
    { seq: 2, type: 'user/message', surfaceOp: 'append', data: { id: 'm1', role: 'user', content: [{ type: 'text', text: 'modify project' }] } },
    // 1. Successful write (create)
    {
      seq: 3,
      type: 'tool/call',
      data: {
        callId: 'c1',
        name: 'write',
        arguments: JSON.stringify({ file_path: 'src/new-helper.js', content: 'export const x = 1;\n' }),
      },
    },
    {
      seq: 4,
      type: 'tool/result',
      data: {
        callId: 'c1',
        message: { role: 'tool', toolCallId: 'c1', isError: false, content: [{ type: 'text', text: 'Created file' }] },
        meta: { operation: 'create', path: '/workspace/demo/src/new-helper.js', diffs: [] },
      },
    },
    // 2. Successful edit (x2 on same file)
    {
      seq: 5,
      type: 'tool/call',
      data: {
        callId: 'c2',
        name: 'edit',
        arguments: JSON.stringify({ file_path: '/workspace/demo/src/app.js', old_string: 'const v = 1;', new_string: 'const v = 2;' }),
      },
    },
    {
      seq: 6,
      type: 'tool/result',
      data: {
        callId: 'c2',
        message: { role: 'tool', toolCallId: 'c2', isError: false, content: [{ type: 'text', text: 'updated' }] },
        meta: { path: '/workspace/demo/src/app.js', diffs: [{ path: '/workspace/demo/src/app.js', oldText: 'const v = 1;', newText: 'const v = 2;' }] },
      },
    },
    {
      seq: 7,
      type: 'tool/call',
      data: {
        callId: 'c3',
        name: 'edit',
        arguments: JSON.stringify({ file_path: 'src/app.js', old_string: 'const v = 2;', new_string: 'const v = 3;' }),
      },
    },
    {
      seq: 8,
      type: 'tool/result',
      data: {
        callId: 'c3',
        message: { role: 'tool', toolCallId: 'c3', isError: false, content: [{ type: 'text', text: 'updated' }] },
        meta: { path: '/workspace/demo/src/app.js', diffs: [{ path: '/workspace/demo/src/app.js', oldText: 'const v = 2;', newText: 'const v = 3;' }] },
      },
    },
    // 3. Failed edit -> MUST BE IGNORED
    {
      seq: 9,
      type: 'tool/call',
      data: {
        callId: 'c4',
        name: 'edit',
        arguments: JSON.stringify({ file_path: 'src/untouched.js', old_string: 'missing', new_string: 'x' }),
      },
    },
    {
      seq: 10,
      type: 'tool/result',
      data: {
        callId: 'c4',
        message: { role: 'tool', toolCallId: 'c4', isError: true, content: [{ type: 'text', text: 'old_string not found' }] },
      },
    },
    // 4. Read-only bash -> MUST BE IGNORED
    {
      seq: 11,
      type: 'tool/call',
      data: {
        callId: 'c5',
        name: 'bash',
        arguments: JSON.stringify({ description: 'Check git status', command: 'git status' }),
      },
    },
    {
      seq: 12,
      type: 'tool/result',
      data: {
        callId: 'c5',
        message: { role: 'tool', toolCallId: 'c5', isError: false, content: [{ type: 'text', text: 'clean' }] },
        meta: { cwd },
      },
    },
    // 5. Mutating bash with secret -> INCLUDED + REDACTED
    {
      seq: 13,
      type: 'tool/call',
      data: {
        callId: 'c6',
        name: 'bash',
        arguments: JSON.stringify({ description: 'Run generator', command: 'API_TOKEN=supersecret123 node scripts/gen.js' }),
      },
    },
    {
      seq: 14,
      type: 'tool/result',
      data: {
        callId: 'c6',
        message: { role: 'tool', toolCallId: 'c6', isError: false, content: [{ type: 'text', text: 'ok' }] },
        meta: { cwd },
      },
    },
    // 6. Interrupted edit without tool/result -> INCLUDED as interrupted
    {
      seq: 15,
      type: 'tool/call',
      data: {
        callId: 'c7',
        name: 'edit',
        arguments: JSON.stringify({ file_path: 'src/in-flight.js', old_string: 'a', new_string: 'b' }),
      },
    },
    { seq: 16, type: 'turn/end', data: { turn: 1 } },
  ];

  const summary = extractRewoundWorkspaceChanges(events, 2, { cwd });
  assert.equal(summary.hasChanges, true);
  assert.equal(summary.totalFiles, 3);
  assert.equal(summary.totalCommands, 1);

  assert.equal(summary.files[0].displayPath, 'src/new-helper.js');
  assert.equal(summary.files[0].action, 'created');
  assert.equal(summary.files[0].status, 'applied');

  assert.equal(summary.files[1].displayPath, 'src/app.js');
  assert.equal(summary.files[1].action, 'modified');
  assert.equal(summary.files[1].editCount, 2);

  assert.equal(summary.files[2].displayPath, 'src/in-flight.js');
  assert.equal(summary.files[2].status, 'interrupted');

  assert.equal(summary.commands[0].command.includes('supersecret123'), false);
  assert.equal(summary.commands[0].command.includes('API_TOKEN=[REDACTED]'), true);

  const note = formatRewindWorkspaceNote(summary);
  assert.ok(note.startsWith('<workspace-changes-from-superseded-turn>'));
  assert.ok(note.endsWith('</workspace-changes-from-superseded-turn>'));
  assert.ok(note.includes('src/new-helper.js'));
  assert.ok(note.includes('src/app.js'));
  assert.ok(note.includes('const v = 3;'));
  assert.ok(note.includes('src/in-flight.js'));
  assert.ok(!note.includes('src/untouched.js'));
  assert.ok(!note.includes('supersecret123'));
  assert.ok(note.length <= MAX_WORKSPACE_NOTE_CHARS);
});

test('inspectRewindChanges and rewindSessionInPlace notify LLM of disk changes by default and respect notifyLlm=false', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-rewind-changes-'));
  const storagePath = path.join(dir, 'store.json');
  try {
    const makeEnv = () => {
      const events = [
        { seq: 0, type: 'system/message', surfaceOp: 'append', data: { message: { id: 'm0', role: 'system', content: [{ type: 'text', text: 'sys' }] } } },
        { seq: 1, type: 'turn/start', data: { turn: 1 } },
        { seq: 2, type: 'user/message', surfaceOp: 'append', data: { id: 'm1', role: 'user', content: [{ type: 'text', text: 'edit foo' }] } },
        { seq: 3, type: 'tool/call', data: { callId: 'call-1', name: 'edit', arguments: JSON.stringify({ file_path: 'src/foo.js', old_string: 'old', new_string: 'new' }) } },
        { seq: 4, type: 'tool/result', surfaceOp: 'append', data: { callId: 'call-1', message: { role: 'tool', toolCallId: 'call-1', isError: false, content: [{ type: 'text', text: 'ok' }] }, meta: { path: '/repo/src/foo.js', diffs: [{ path: '/repo/src/foo.js', oldText: 'old', newText: 'new' }] } } },
        { seq: 5, type: 'assistant/message', surfaceOp: 'append', data: { message: { id: 'm2', role: 'assistant', content: [{ type: 'text', text: 'done' }] } } },
        { seq: 6, type: 'turn/end', data: { turn: 1 } },
      ];
      const surfaceNodes = [0, 2, 4, 5];
      const appendedCalls = [];
      const mockAgent = {
        cwd: '/repo',
        running: false,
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
                return id === 'sess-disk' ? { agent: mockAgent } : { error: new Error('not found') };
              },
            };
          }
          return undefined;
        },
      };
      return { mockCtx, appendedCalls };
    };

    const store = new SideStore({ storagePath });
    const env1 = makeEnv();

    // 1. Inspect via direct helper and via HTTP handler
    const inspected = await inspectRewindChanges(env1.mockCtx, { sessionId: 'sess-disk', targetSeq: 2, targetTurn: 1 });
    assert.equal(inspected.hasChanges, true);
    assert.equal(inspected.totalFiles, 1);
    assert.equal(inspected.files[0].displayPath, 'src/foo.js');

    const handler = createHttpApiHandler(store, {
      inspectRewind: (payload) => inspectRewindChanges(env1.mockCtx, payload),
      rewindSession: (payload) => rewindSessionInPlace(env1.mockCtx, store, payload),
    });
    const httpRes = await handler(new Request('http://localhost/api/dsh-side', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'session.rewindInspect', sessionId: 'sess-disk', targetSeq: 2, targetTurn: 1 }),
    }));
    assert.equal(httpRes.status, 200);
    const httpJson = await httpRes.json();
    assert.equal(httpJson.ok, true);
    assert.equal(httpJson.data.hasChanges, true);
    assert.equal(httpJson.data.files[0].displayPath, 'src/foo.js');

    // 2. Rewind with notifyLlm=true (default) -> appends workspace note that survives llm/stream filtering
    const resNotify = await rewindSessionInPlace(env1.mockCtx, store, {
      sessionId: 'sess-disk',
      targetSeq: 2,
      targetTurn: 1,
      notifyLlm: true,
      scheduleDelayedMem0Sweep: false,
    });
    assert.equal(resNotify.workspaceChanges.hasChanges, true);
    assert.equal(resNotify.workspaceChanges.notifiedLlm, true);
    assert.equal(env1.appendedCalls.length, 1);
    assert.equal(env1.appendedCalls[0].data.source.kind, REWIND_WORKSPACE_NOTE_SOURCE_KIND);
    assert.ok(env1.appendedCalls[0].data.content[0].text.includes('src/foo.js'));

    // llm/stream filter MUST preserve workspace note, while stripping silent markers & merged prefix markers
    const llmOpts = {
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'sys' }] },
        env1.appendedCalls[0].data,
        { role: 'user', source: { kind: REWIND_SOURCE_KIND }, content: [{ type: 'text', text: REWIND_MARKER_TEXT }] },
        { role: 'user', content: [{ type: 'text', text: `${REWIND_MARKER_TEXT}edited prompt` }] },
      ],
    };
    assert.equal(stripRewindMarkersFromLlmOptions(llmOpts), true);
    assert.equal(llmOpts.messages.length, 3);
    assert.equal(llmOpts.messages[1].source.kind, REWIND_WORKSPACE_NOTE_SOURCE_KIND);
    assert.equal(llmOpts.messages[2].content[0].text, 'edited prompt');

    // 3. Rewind with notifyLlm=false -> format-v4-valid silent empty user/message placeholder (content: [], zero text leaked to LLM)
    const env2 = makeEnv();
    const resSilent = await rewindSessionInPlace(env2.mockCtx, store, {
      sessionId: 'sess-disk',
      targetSeq: 2,
      targetTurn: 1,
      notifyLlm: false,
      scheduleDelayedMem0Sweep: false,
    });
    assert.equal(resSilent.workspaceChanges.hasChanges, true);
    assert.equal(resSilent.workspaceChanges.notifiedLlm, false);
    assert.equal(env2.appendedCalls[0].type, 'user/message');
    assert.equal(env2.appendedCalls[0].data.source.kind, REWIND_SOURCE_KIND);
    assert.deepEqual(env2.appendedCalls[0].data.content, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SideClientController inspects rewind changes gracefully and forwards notifyLlm flag on resend', async () => {
  const posted = [];
  const sent = [];
  const session = { sessionId: 'sess-client' };
  const controller = new SideClientController({
    sessions: { binding: (id) => (id === 'sess-client' ? { session } : null) },
  });
  controller.setConversation({
    sendSession(...args) {
      sent.push(args);
      return { kind: 'success' };
    },
  });

  // 1. Inspect returns structured summary
  controller._post = async (body) => {
    posted.push(body);
    if (body.action === 'session.rewindInspect') {
      return {
        hasChanges: true,
        totalFiles: 1,
        totalCommands: 0,
        files: [{ path: '/repo/a.js', displayPath: 'a.js', action: 'modified', status: 'applied', editCount: 1 }],
        commands: [],
      };
    }
    return { hiddenTurns: [2] };
  };
  const info = await controller.inspectRewindChanges('sess-client', { targetSeq: 4, targetTurn: 2 });
  assert.equal(info.hasChanges, true);
  assert.equal(info.files[0].displayPath, 'a.js');

  await controller.rewindAndResend('sess-client', {
    targetSeq: 4,
    targetTurn: 2,
    newText: 'revised prompt',
    notifyLlm: false,
  });
  assert.equal(posted[1].action, 'session.rewind');
  assert.equal(posted[1].notifyLlm, false);
  assert.equal(sent.length, 1);

  // 2. Inspect degrades cleanly to empty summary if host is older/unreachable
  controller._post = async () => { throw new Error('UNKNOWN_ACTION'); };
  const fallback = await controller.inspectRewindChanges('sess-client', { targetSeq: 4 });
  assert.equal(fallback.hasChanges, false);
  assert.deepEqual(fallback.files, []);
  assert.deepEqual(fallback.commands, []);
});
