import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_EDIT_PLUGIN_REFERENCES,
  MAX_EDIT_SESSION_REFERENCES,
  allocatePluginRefLabel,
  allocateSessionRefLabel,
  createEditReferencePicker,
  decodePluginReferenceUri,
  decodeSessionReferenceUri,
  editReferenceHit,
  editReferenceKeyAction,
  encodeSessionReferenceUri,
  extractInitialEditSessionRefs,
  findActiveEditSessionRefs,
  formatEditFileMention,
  formatPluginReferenceMention,
  formatSessionReferenceMention,
  removeSessionRefFromDraft,
  serializeEditSessionRefs,
} from '../src/client/edit-reference-picker.js';
import { SideClientController } from '../src/client/api-client.js';
import {
  combineEditableNotesAndDraft,
  extractEditableNotesBlock,
  formatAttachedAnnotationsForSend,
} from '../src/shared/review-formatter.js';

function makeSessionCandidate(sessionId, title, extra = {}) {
  const mention = formatSessionReferenceMention({ sessionId, label: title });
  return {
    sessionId,
    label: title,
    displayTitle: title,
    mention,
    sameWorkspace: true,
    createdAt: Date.now() - 5 * 60 * 1000,
    ...extra,
  };
}

test('session reference URI codec matches DSH canonical base64url(JSON.stringify(id)) format', () => {
  for (const id of ['session-abc-123', 'sess_中文_01', 'id/with+special=chars']) {
    const uri = encodeSessionReferenceUri(id);
    assert.ok(uri.startsWith('dsh-session:'));
    const expectedPayload = Buffer.from(JSON.stringify(id), 'utf8').toString('base64url');
    assert.equal(uri, `dsh-session:${expectedPayload}`);
    assert.equal(decodeSessionReferenceUri(uri), id);
  }
  assert.equal(decodeSessionReferenceUri('http://example.com'), null);
  assert.equal(decodeSessionReferenceUri('dsh-session:not-valid-json'), null);
  assert.equal(decodeSessionReferenceUri('dsh-session:MTIz'), null, 'non-string JSON payload must fail');

  const escapedMention = formatSessionReferenceMention({ sessionId: 's-1', label: 'A [test]\\v1\nline2' });
  assert.equal(
    escapedMention,
    `@[A [test\\]\\\\v1 line2](${encodeSessionReferenceUri('s-1')})`,
  );
});

test('editReferenceHit matches valid @ and @" tokens and ignores emails, @@, and completed mentions', () => {
  assert.deepEqual(editReferenceHit('@', 1, 1), { start: 0, caret: 1, query: '', quoted: false });
  assert.deepEqual(editReferenceHit('参考 @排查', 6, 6), { start: 3, caret: 6, query: '排查', quoted: false });
  assert.deepEqual(editReferenceHit('（@CA）', 4, 4), { start: 1, caret: 4, query: 'CA', quoted: false });
  const quotedText = '查看 @"my folder/a';
  assert.deepEqual(editReferenceHit(quotedText, quotedText.length, quotedText.length), {
    start: 3,
    caret: quotedText.length,
    query: 'my folder/a',
    quoted: true,
  });

  for (const text of [
    '普通文本',
    'alice@example.com',
    '@@',
    '参考 @"closed path"',
    formatSessionReferenceMention({ sessionId: 's-1', label: '标题' }),
  ]) {
    assert.equal(editReferenceHit(text, text.length, text.length), null, `should ignore "${text}"`);
  }
  assert.equal(editReferenceHit('@foo', 1, 3), null, 'non-collapsed selection must not trigger');
});

test('createEditReferencePicker queries sessions and files, supports tabs, drill-down, and picking', async () => {
  const sessionCalls = [];
  const fileCalls = [];
  const s1 = makeSessionCandidate('sess-1', 'CA精确历史豁免继承方案');
  const s2 = makeSessionCandidate('sess-2', 'dsh-precheck 界面优化', {
    sameWorkspace: false,
    cwd: '/Users/dev/projects/precheck',
  });
  const sub = makeSessionCandidate('sess-sub', '子任务审查');
  const files = [
    { path: 'src', kind: 'directory' },
    { path: 'package.json', kind: 'file' },
  ];

  const ctx = {
    get(key) {
      if (key === 'remote:sessionReferenceResolver') {
        return {
          candidates: async (sid, query, signal) => {
            sessionCalls.push({ sid, query, aborted: signal.aborted });
            const all = [s1, s2, sub];
            const filtered = query ? all.filter((c) => c.label.toLowerCase().includes(query.toLowerCase())) : all;
            return { ok: true, value: filtered };
          },
        };
      }
      if (key === 'remote:fileReferences') {
        return {
          list: async (sid, query, signal) => {
            fileCalls.push({ sid, query, aborted: signal.aborted });
            if (query === 'src/') {
              return { ok: true, value: [{ path: 'src/index.js', kind: 'file' }] };
            }
            const filtered = query ? files.filter((f) => f.path.includes(query)) : files;
            return { ok: true, value: filtered };
          },
        };
      }
      if (key === 'remote') return { $host: { home: '/Users/dev' } };
      return undefined;
    },
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: {
            'sess-sub': { id: 'sess-sub', origin: 'subagent', parentId: 'sess-main', updatedAt: Date.now() - 20_000 },
          },
        }),
      },
    },
  };

  const states = [];
  const picker = createEditReferencePicker(ctx, 'sess-main', (st) => states.push(st), {
    translate: (k) => k,
  });

  await picker.track('参考 @', 4, 4);
  const initial = states.at(-1);
  assert.equal(initial.status, 'ready');
  assert.deepEqual(initial.counts, { all: 5, sessions: 3, files: 2, plugins: 0 });
  // Plain '@' surfaces subagents -> sessions -> files so sessions are immediately reachable.
  assert.deepEqual(initial.items.map((x) => x.key), [
    'session:sess-sub',
    'session:sess-1',
    'session:sess-2',
    'file:directory:src',
    'file:file:package.json',
  ]);
  assert.ok(initial.items[2].description.startsWith('~/projects/precheck'), 'cwd should abbreviate home directory');

  // Switch filter tabs locally without extra RPCs.
  const callsBeforeTab = sessionCalls.length + fileCalls.length;
  picker.setFilter('files');
  assert.equal(sessionCalls.length + fileCalls.length, callsBeforeTab);
  assert.deepEqual(states.at(-1).items.map((x) => x.name), ['src/', 'package.json']);

  // Drill into directory 'src/' with Tab without closing the picker.
  const drilled = picker.pick(0, '参考 @', 4, 4, { action: 'drill' });
  assert.deepEqual(drilled, { kind: 'drill', text: '参考 @src/', caret: 8 });
  assert.notEqual(states.at(-1).status, 'closed');

  // Track drilled path -> lists files inside src/.
  await picker.track(drilled.text, drilled.caret, drilled.caret);
  assert.deepEqual(states.at(-1).items.map((x) => x.path), ['src/index.js']);
  const pickedFile = picker.pick(0, drilled.text, drilled.caret, drilled.caret);
  assert.deepEqual(pickedFile, { kind: 'file', text: '参考 @src/index.js ', caret: 17 });
  assert.equal(states.at(-1).status, 'closed');

  // Pick a session reference and enforce MAX_EDIT_SESSION_REFERENCES (3).
  await picker.track('参考 @CA', 6, 6);
  const pickedSess = picker.pick(0, '参考 @CA', 6, 6, { activeRefs: [], knownRefs: [] });
  assert.equal(pickedSess.kind, 'session');
  assert.equal(pickedSess.text, '参考 @CA精确历史豁免继承方案 ');
  assert.equal(pickedSess.ref.sessionId, 'sess-1');
  assert.equal(pickedSess.ref.mention, s1.mention);

  await picker.track('继续 @dsh', 7, 7);
  const blocked = picker.pick(0, '继续 @dsh', 7, 7, {
    activeRefs: [
      { sessionId: 'a', label: 'A', mention: formatSessionReferenceMention({ sessionId: 'a', label: 'A' }) },
      { sessionId: 'b', label: 'B', mention: formatSessionReferenceMention({ sessionId: 'b', label: 'B' }) },
      { sessionId: 'c', label: 'C', mention: formatSessionReferenceMention({ sessionId: 'c', label: 'C' }) },
    ],
  });
  assert.deepEqual(blocked, { kind: 'limit-exceeded', refKind: 'session', max: MAX_EDIT_SESSION_REFERENCES });
  picker.dispose();
});

test('path queries and quoted @" put files first and skip session lookup for quoted paths', async () => {
  let sessionLookups = 0;
  const ctx = {
    get(key) {
      if (key === 'remote:sessionReferenceResolver') {
        return {
          candidates: async () => {
            sessionLookups += 1;
            return { ok: true, value: [makeSessionCandidate('s-9', 'src/utils discussion')] };
          },
        };
      }
      if (key === 'remote:fileReferences') {
        return {
          list: async (_sid, q) => ({
            ok: true,
            value: [{ path: q.includes('space') ? 'docs/my space.md' : 'src/utils.js', kind: 'file' }],
          }),
        };
      }
      return undefined;
    },
  };
  const states = [];
  const picker = createEditReferencePicker(ctx, 'self', (s) => states.push(s));

  await picker.track('@src/u', 6, 6);
  assert.equal(states.at(-1).items[0].kind, 'file', 'path query with / puts files first');
  assert.equal(sessionLookups, 1);

  await picker.track('@"my space', 10, 10);
  assert.equal(sessionLookups, 1, 'quoted @" must skip session lookup');
  assert.equal(states.at(-1).filter, 'files');
  const picked = picker.pick(0, '@"my space', 10, 10);
  assert.deepEqual(picked, { kind: 'file', text: '@"docs/my space.md" ', caret: 20 });

  // Returning to plain @ restores the user's 'all' filter (was not permanently clobbered).
  await picker.track('@s', 2, 2);
  assert.equal(states.at(-1).filter, 'all');
  picker.dispose();
});

test('aborting superseded queries, fail-open partial failure, and key actions', async () => {
  const signals = [];
  let resolveFirst;
  let resolveSecond;
  const ctx = {
    get(key) {
      if (key === 'remote:sessionReferenceResolver') {
        return {
          candidates: (_sid, q, signal) => {
            signals.push({ q, signal });
            return new Promise((done) => {
              if (q === 'a') resolveFirst = done;
              else resolveSecond = done;
            });
          },
        };
      }
      if (key === 'remote:fileReferences') {
        return { list: async () => ({ ok: false }) };
      }
      return undefined;
    },
  };

  const states = [];
  const picker = createEditReferencePicker(ctx, 'self', (s) => states.push(s));
  const p1 = picker.track('@a', 2, 2);
  assert.equal(states.at(-1).status, 'loading');
  const p2 = picker.track('@ab', 3, 3);
  assert.equal(signals[0].signal.aborted, true, 'first request must abort when query changes');

  resolveFirst({ ok: true, value: [makeSessionCandidate('old', 'Old')] });
  await p1;
  assert.equal(states.at(-1).status, 'loading', 'stale response must be ignored');

  resolveSecond({ ok: true, value: [makeSessionCandidate('new', 'New Match')] });
  await p2;
  assert.equal(states.at(-1).status, 'ready', 'succeeds fail-open even when fileReferences failed');
  assert.deepEqual(states.at(-1).items.map((x) => x.sessionId), ['new']);

  const dirMenu = {
    status: 'ready',
    index: 0,
    items: [{ kind: 'file', drill: true }, { kind: 'session', drill: false }],
  };
  assert.equal(editReferenceKeyAction({ key: 'Tab' }, dirMenu, false), 'drill');
  assert.equal(editReferenceKeyAction({ key: 'Enter' }, dirMenu, false), 'pick');
  assert.equal(editReferenceKeyAction({ key: 'Tab' }, { ...dirMenu, index: 1 }, false), 'pick');
  assert.equal(editReferenceKeyAction({ key: 'Enter', metaKey: true }, dirMenu, false), 'save');
  assert.equal(editReferenceKeyAction({ key: 'Enter' }, dirMenu, true), undefined, 'IME composing must not be intercepted');
  assert.equal(editReferenceKeyAction({ key: 'Enter', shiftKey: true }, dirMenu, false), undefined);
  assert.equal(editReferenceKeyAction({ key: 'Escape' }, dirMenu, false), 'dismiss');
  assert.equal(editReferenceKeyAction({ key: 'Escape' }, { status: 'closed', items: [] }, false), 'cancel');
  picker.dispose();
});

test('existing session references are restored on edit, removed cleanly, and serialized without touching notes', async () => {
  const recallRefA = { sessionId: 'sess-short', label: '项目设计' };
  const recallRefB = { sessionId: 'sess-long', label: '项目设计 2026 评审' };
  const ctx = {
    sessions: {
      binding: () => ({
        eventSource: {
          getSnapshot: () => ({
            entries: [
              {
                type: 'event',
                event: {
                  type: 'user/message',
                  seq: 11,
                  data: {
                    source: {
                      kind: 'session-reference',
                      form: 'recall',
                      version: 1,
                      references: [recallRefA, recallRefB],
                    },
                  },
                },
              },
            ],
          }),
        },
      }),
    },
  };

  // Original message has both notes (whose quote happens to contain '@项目设计') and user body referencing both sessions.
  const storedText = formatAttachedAnnotationsForSend(
    [{ selectedText: '助手曾提到 @项目设计 的历史结论', comment: '核对一下' }],
    '结合 @项目设计 2026 评审 和 @项目设计 帮我总结',
    { locale: 'zh' },
  );
  const extracted = extractEditableNotesBlock(storedText);
  const restored = extractInitialEditSessionRefs(ctx, 'sess-main', 10, extracted.bodyText, [recallRefA.label, recallRefB.label]);
  assert.equal(restored.refs.length, 2);
  assert.equal(restored.text, '结合 @项目设计 2026 评审 和 @项目设计 帮我总结');

  // Longest-label-first matching distinguishes prefix labels cleanly.
  const active = findActiveEditSessionRefs(restored.text, restored.refs, 'sess-main');
  assert.deepEqual(active.map((r) => r.sessionId), ['sess-long', 'sess-short']);

  // Serialize ONLY the user draft, then combine with notes: note excerpt stays untouched!
  const serialized = serializeEditSessionRefs(restored.text, restored.refs, 'sess-main');
  assert.deepEqual(serialized.referencedSessionIds, ['sess-long', 'sess-short']);
  const finalPayload = combineEditableNotesAndDraft(extracted.notes, serialized.text);
  assert.ok(finalPayload.includes('> 助手曾提到 @项目设计 的历史结论'), 'quoted note text must not be mutated');
  assert.ok(finalPayload.includes(formatSessionReferenceMention(recallRefB)));
  assert.ok(finalPayload.includes(formatSessionReferenceMention(recallRefA)));

  // Removing a chip removes its @label and collapses redundant spaces cleanly.
  const afterRemove = removeSessionRefFromDraft('参考 @项目设计 2026 评审，继续', restored.refs[1]);
  assert.equal(afterRemove, '参考，继续');
  assert.deepEqual(findActiveEditSessionRefs(afterRemove, restored.refs, 'sess-main'), []);

  // Disambiguating two distinct sessions with identical titles.
  const dupFirst = allocateSessionRefLabel([], 'sess-aaaa11', '排查问题');
  const dupSecond = allocateSessionRefLabel([dupFirst], 'sess-bbbb22', '排查问题');
  assert.equal(dupFirst.label, '排查问题');
  assert.equal(dupSecond.label, '排查问题 (bbbb22)');
  assert.notEqual(dupFirst.mention, dupSecond.mention);

  // End-to-end rewindAndResend passes canonical @[label](dsh-session:...) verbatim.
  const sent = [];
  const session = { sessionId: 'sess-main' };
  const controller = new SideClientController({ sessions: { binding: () => ({ session }) } });
  controller._post = async (body) => {
    assert.equal(body.action, 'session.rewind');
    return { hiddenTurns: [4] };
  };
  controller.setConversation({
    sendSession: (...args) => {
      sent.push(args);
      return { kind: 'success' };
    },
  });
  await controller.rewindAndResend('sess-main', { targetTurn: 4, newText: finalPayload });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][1], finalPayload);
});

test('formatEditFileMention quotes paths with spaces and keeps open quote for directories', () => {
  assert.equal(formatEditFileMention({ path: 'src/app.js', kind: 'file' }, false), '@src/app.js');
  assert.equal(formatEditFileMention({ path: 'src', kind: 'directory' }, false), '@src/');
  assert.equal(formatEditFileMention({ path: 'my docs/a.md', kind: 'file' }, false), '@"my docs/a.md"');
  assert.equal(formatEditFileMention({ path: 'my docs', kind: 'directory' }, false), '@"my docs/');
});

test('@plugin reference codec, picker discovery, restoration, collision disambiguation, and serialization', async () => {
  const mention = formatPluginReferenceMention({ packageName: '@sail-fang/dsh-margin', label: 'Margin [v1]' });
  assert.equal(mention, '@[Margin [v1\\]](dsh-plugin:@sail-fang/dsh-margin)');
  assert.equal(decodePluginReferenceUri('dsh-plugin:@sail-fang/dsh-margin'), '@sail-fang/dsh-margin');
  assert.equal(decodePluginReferenceUri('dsh-plugin:../bad'), null);
  assert.equal(editReferenceHit(mention, mention.length, mention.length), null, 'completed plugin mention must not re-open menu');

  let bundleFetches = 0;
  const bundles = [
    {
      name: '@sail-fang/dsh-margin',
      installed: true,
      meta: { title: { zh: '边栏批注', en: 'Margin' }, description: { zh: '侧边对话与批注' } },
    },
    {
      name: 'dsh-mem0',
      installed: true,
      meta: { title: 'Mem0 长期记忆', description: 'Local SQLite memory' },
    },
    {
      name: '@deepseek-ai/dsh-base',
      installed: false,
      meta: { title: 'Base' },
    },
  ];
  const ctx = {
    locale: { getLocale: () => ({ active: 'zh' }) },
    get(key) {
      if (key === 'remote:pluginManager') {
        return {
          listBundles: async () => {
            bundleFetches += 1;
            return { ok: true, value: bundles };
          },
        };
      }
      if (key === 'remote:sessionReferenceResolver') {
        return {
          candidates: async (_sid, q) => ({
            ok: true,
            value: q && !'边栏批注'.includes(q) ? [] : [makeSessionCandidate('sess-p1', '边栏批注')],
          }),
        };
      }
      return undefined;
    },
  };

  const states = [];
  const picker = createEditReferencePicker(ctx, 'self', (s) => states.push(s), { translate: (k) => k });
  await picker.track('检查 @', 4, 4);
  assert.equal(bundleFetches, 1);
  assert.deepEqual(states.at(-1).counts, { all: 3, sessions: 1, files: 0, plugins: 2 });

  // Filter locally to plugins tab, pick 'Mem0 长期记忆'
  picker.setFilter('plugins');
  assert.deepEqual(states.at(-1).items.map((x) => x.packageName), ['@sail-fang/dsh-margin', 'dsh-mem0']);
  const pickedPlugin = picker.pick(1, '检查 @', 4, 4, { activeRefs: [], knownRefs: [] });
  assert.equal(pickedPlugin.kind, 'plugin');
  assert.equal(pickedPlugin.text, '检查 @Mem0 长期记忆 ');
  assert.equal(pickedPlugin.ref.packageName, 'dsh-mem0');
  assert.equal(pickedPlugin.ref.mention, '@[Mem0 长期记忆](dsh-plugin:dsh-mem0)');

  // Subsequent query reuses cached plugin catalog (no extra listBundles RPC)
  await picker.track('排查 @mem0', 8, 8);
  assert.equal(bundleFetches, 1);
  assert.deepEqual(states.at(-1).items.map((x) => x.packageName), ['dsh-mem0']);

  // Enforce MAX_EDIT_PLUGIN_REFERENCES (8)
  const eightPlugins = Array.from({ length: MAX_EDIT_PLUGIN_REFERENCES }, (_, i) => ({
    kind: 'plugin',
    packageName: `pkg-${i}`,
    label: `Pkg ${i}`,
    mention: formatPluginReferenceMention({ packageName: `pkg-${i}`, label: `Pkg ${i}` }),
  }));
  const blocked = picker.pick(0, '排查 @mem0', 8, 8, { activeRefs: eightPlugins, knownRefs: eightPlugins });
  assert.deepEqual(blocked, { kind: 'limit-exceeded', refKind: 'plugin', max: MAX_EDIT_PLUGIN_REFERENCES });

  // Restoring a message with existing raw @[label](dsh-plugin:...) + disambiguating colliding session & plugin labels
  const existingBody = `帮我查 @[边栏批注](dsh-plugin:@sail-fang/dsh-margin) 和 @[Mem0 长期记忆](dsh-plugin:dsh-mem0)`;
  const restored = extractInitialEditSessionRefs({}, 'self', 1, existingBody, []);
  assert.equal(restored.text, '帮我查 @边栏批注 和 @Mem0 长期记忆');
  assert.deepEqual(restored.refs.map((r) => `${r.kind}:${r.packageName}`), [
    'plugin:@sail-fang/dsh-margin',
    'plugin:dsh-mem0',
  ]);

  // Session with same title as an existing plugin ref gets cleanly disambiguated
  const sessionSameTitle = allocateSessionRefLabel(restored.refs, 'sess-123456', '边栏批注');
  assert.equal(sessionSameTitle.label, '边栏批注 (123456)');
  const pluginDup = allocatePluginRefLabel([sessionSameTitle, ...restored.refs], 'other-pkg', '边栏批注');
  assert.equal(pluginDup.label, '边栏批注 (other-pkg)');

  const serialized = serializeEditSessionRefs(
    `${restored.text} 参考 @${sessionSameTitle.label}`,
    [...restored.refs, sessionSameTitle],
    'self',
  );
  assert.deepEqual(serialized.referencedPluginPackages, ['@sail-fang/dsh-margin', 'dsh-mem0']);
  assert.deepEqual(serialized.referencedSessionIds, ['sess-123456']);
  assert.ok(serialized.text.includes('@[边栏批注](dsh-plugin:@sail-fang/dsh-margin)'));
  assert.ok(serialized.text.includes(sessionSameTitle.mention));

  // Removing a plugin chip removes its @label cleanly
  assert.equal(removeSessionRefFromDraft('帮我查 @Mem0 长期记忆 看看', restored.refs[1]), '帮我查 看看');
  picker.dispose();
});

test('createEditReferencePicker filters out archived sessions and side-chat forks', async () => {
  const ctx = {
    get(key) {
      if (key === 'remote:sessionReferenceResolver') {
        return {
          candidates: async () => ({
            ok: true,
            value: [
              makeSessionCandidate('sess-live', 'CA精确历史豁免继承方案'),
              makeSessionCandidate('sess-archived', 'CA精确历史豁免继承方案'),
              makeSessionCandidate('sess-native-side', 'CA精确历史豁免继承方案'),
              makeSessionCandidate('sess-legacy-side', 'CA精确历史豁免继承方案'),
            ],
          }),
        };
      }
      if (key === 'workspaces') {
        return { list: { getSnapshot: () => ({ archivedSessionIds: ['sess-archived'] }) } };
      }
      return undefined;
    },
    sessions: {
      list: {
        getSnapshot: () => ({
          byId: {
            'sess-live': { id: 'sess-live' },
            'sess-archived': { id: 'sess-archived' },
            'sess-native-side': { id: 'sess-native-side', origin: 'side' },
            'sess-legacy-side': { id: 'sess-legacy-side' },
          },
        }),
      },
    },
  };
  const states = [];
  const picker = createEditReferencePicker(ctx, 'self', (s) => states.push(s), {
    translate: (k) => k,
    isHiddenSideChat: (id) => id === 'sess-legacy-side',
  });
  await picker.track('@CA', 3, 3);
  assert.deepEqual(states.at(-1).items.map((x) => x.sessionId), ['sess-live']);
  picker.dispose();
});
