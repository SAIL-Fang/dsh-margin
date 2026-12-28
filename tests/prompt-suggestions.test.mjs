import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import test from 'node:test';
import {
  createOptionsStreamFilter,
  derivePickedOptions,
  extractTrailingOptions,
  toggleSuggestionInDraft,
} from '../src/shared/prompt-suggestions.js';
import {
  PROMPT_SUGGESTIONS_CONTEXT_NAME,
  PROMPT_SUGGESTIONS_PRESTEP_SOURCE_KIND,
  PROMPT_SUGGESTIONS_SECTION_NAME,
  appendTailOptionsReminderToLlmOptions,
  registerPromptSuggestionsPreStepReminder,
  registerPromptSuggestionsSystemPrompt,
  shouldInterceptLlmCallForSuggestions,
  wrapLlmStreamForPromptSuggestions,
} from '../src/host/prompt-suggestions.js';
import { REWIND_MARKER_TEXT, stripRewindMarkersFromLlmOptions } from '../src/host/rewind.js';
import { SideStore } from '../src/host/side-store.js';
import { createHttpApiHandler } from '../src/host/http-api.js';
import { SideClientController } from '../src/client/api-client.js';
import {
  createPromptSuggestionsComponents,
  extractLatestAssistantState,
  isSameLatestAssistantState,
} from '../src/client/prompt-suggestions.js';

test('extractTrailingOptions parses standalone, fullwidth, bold, and glued markers while ignoring code and mid-text prose', () => {
  const std = extractTrailingOptions('已完成修改。\n\n[OPTIONS: 改回 still_true，并补上任务提示 | 只把那条改回 still_true | 先不改]');
  assert.equal(std.matched, true);
  assert.equal(std.cleanText, '已完成修改。');
  assert.deepEqual(std.options, ['改回 still_true，并补上任务提示', '只把那条改回 still_true', '先不改']);

  const fullwidth = extractTrailingOptions('好的。\n**[OPTIONS：运行测试 ｜ 直接提交]**\n');
  assert.equal(fullwidth.matched, true);
  assert.equal(fullwidth.cleanText, '好的。');
  assert.deepEqual(fullwidth.options, ['运行测试', '直接提交']);

  const glued = extractTrailingOptions('Done. [OPTIONS: Show diff | Commit now]');
  assert.equal(glued.matched, true);
  assert.equal(glued.cleanText, 'Done.');
  assert.deepEqual(glued.options, ['Show diff', 'Commit now']);

  // Fenced code block must NOT match.
  const fenced = extractTrailingOptions('示例：\n```\n[OPTIONS: A | B]\n```');
  assert.equal(fenced.matched, false);
  assert.deepEqual(fenced.options, []);

  // Inline backtick must NOT match.
  const inlineCode = extractTrailingOptions('写法是 `[OPTIONS: A | B]`');
  assert.equal(inlineCode.matched, false);

  // Prose continuing after marker must NOT match.
  const midProse = extractTrailingOptions('[OPTIONS: A | B] explains the syntax.');
  assert.equal(midProse.matched, false);
});

test('createOptionsStreamFilter strips trailing [OPTIONS:] cleanly across arbitrary chunk splits without losing normal text', () => {
  const filter = createOptionsStreamFilter();
  const chunks = ['这是回答的正文。', '\n', '\n', '[OPT', 'IONS: 选项一 | ', '选项二 | 选项三]'];
  let streamed = '';
  for (const c of chunks) {
    streamed += filter.push(c);
  }
  const done = filter.finish();
  streamed += done.flushDelta;
  assert.equal(done.matched, true);
  assert.equal(done.finalText, '这是回答的正文。');
  assert.equal(streamed, '这是回答的正文。');
  assert.deepEqual(done.options, ['选项一', '选项二', '选项三']);

  // False-positive bracket prefix flushes cleanly.
  const f2 = createOptionsStreamFilter();
  let s2 = '';
  for (const c of ['Look at ', '[O', 'bject] and ', '[OPTIONS: A | B]', ' in prose.']) {
    s2 += f2.push(c);
  }
  const d2 = f2.finish();
  s2 += d2.flushDelta;
  assert.equal(d2.matched, false);
  assert.equal(s2, 'Look at [Object] and [OPTIONS: A | B] in prose.');
});

test('toggleSuggestionInDraft and derivePickedOptions handle CJK and English multi-select + removal + user prefix', () => {
  const opts = ['改回 still_true，并补上任务提示', '只把那条改回 still_true', '先不改'];

  const s1 = toggleSuggestionInDraft('', [], opts[0], opts);
  assert.equal(s1.draft, '改回 still_true，并补上任务提示');
  assert.deepEqual(s1.picked, [opts[0]]);

  const s2 = toggleSuggestionInDraft(s1.draft, s1.picked, opts[1], opts);
  assert.equal(s2.draft, '改回 still_true，并补上任务提示，只把那条改回 still_true');
  assert.deepEqual(s2.picked, [opts[0], opts[1]]);
  assert.deepEqual(derivePickedOptions(s2.draft, opts), [opts[0], opts[1]]);

  // Removing the first picked option leaves only the second.
  const s3 = toggleSuggestionInDraft(s2.draft, s2.picked, opts[0], opts);
  assert.equal(s3.draft, '只把那条改回 still_true');
  assert.deepEqual(s3.picked, [opts[1]]);

  // Preserving a user-typed prefix.
  const s4 = toggleSuggestionInDraft('顺便确认下', [], opts[2], opts);
  assert.equal(s4.draft, '顺便确认下，先不改');
  const s5 = toggleSuggestionInDraft(s4.draft, s4.picked, opts[2], opts);
  assert.equal(s5.draft, '顺便确认下');

  // English uses `, ` separator.
  const enOpts = ['Run tests', 'Show diff'];
  const e1 = toggleSuggestionInDraft('', [], enOpts[0], enOpts);
  const e2 = toggleSuggestionInDraft(e1.draft, e1.picked, enOpts[1], enOpts);
  assert.equal(e2.draft, 'Run tests, Show diff');
});

test('wrapLlmStreamForPromptSuggestions strips options, preserves replayState, and skips tool-calling steps', async () => {
  async function* makeStream(items) {
    for (const item of items) yield item;
  }

  const replayState = { response: { id: 'resp-1', signature: 'sig-xyz' } };
  let completed = null;
  const yielded = [];
  for await (const chunk of wrapLlmStreamForPromptSuggestions(makeStream([
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text: '核对完成。' },
    { type: 'text-delta', index: 0, text: '\n\n[OPTIONS: 改回 still_true | 先不改]' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '核对完成。\n\n[OPTIONS: 改回 still_true | 先不改]' } },
    { type: 'finish', reason: { kind: 'stop' }, replayState },
  ]), { onComplete: (info) => { completed = info; } })) {
    yielded.push(chunk);
  }

  const joinedDeltas = yielded.filter((c) => c.type === 'text-delta').map((c) => c.text).join('');
  assert.equal(joinedDeltas, '核对完成。');
  const blockEnd = yielded.find((c) => c.type === 'block-end');
  assert.equal(blockEnd.block.text, '核对完成。');
  const finish = yielded.find((c) => c.type === 'finish');
  assert.deepEqual(finish.replayState, replayState);
  assert.equal(completed.hasToolCalls, false);
  assert.equal(completed.finishKind, 'stop');
  assert.deepEqual(completed.options, ['改回 still_true', '先不改']);

  // Tool-calling step flags hasToolCalls = true.
  let toolCompleted = null;
  for await (const _chunk of wrapLlmStreamForPromptSuggestions(makeStream([
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: 'call-1', name: 'read', argumentsDelta: '{}' },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: 'call-1', name: 'read', arguments: '{}' } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]), { onComplete: (info) => { toolCompleted = info; } })) {
    // drain
  }
  assert.equal(toolCompleted.hasToolCalls, true);
  assert.equal(toolCompleted.finishKind, 'tool-calls');
});

test('Host systemPrompt policy, SideStore settings, and HTTP API toggle suggestions cleanly and skip subagents', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-sug-'));
  try {
    const store = new SideStore({ storagePath: path.join(dir, 'store.json') });
    await store.ensureLoaded();
    assert.equal(store.isPromptSuggestionsEnabledSync(), true);

    let registeredSection = null;
    let registeredContext = null;
    const fakeCtx = {
      systemPrompt: {
        section(def) {
          registeredSection = def;
          return () => {};
        },
        context(def) {
          registeredContext = def;
          return () => {};
        },
        getSectionOrder: () => 500,
        getContextOrder: () => 900,
      },
      sessions: {
        get: (id) => (id === 'sub-1' ? { header: { origin: 'subagent', delegationDepth: 1 } } : { header: {} }),
      },
    };
    registerPromptSuggestionsSystemPrompt(fakeCtx, store);
    assert.equal(registeredSection.name, PROMPT_SUGGESTIONS_SECTION_NAME);
    assert.equal(registeredContext.name, PROMPT_SUGGESTIONS_CONTEXT_NAME);
    assert.ok(registeredSection.text({ session: { header: {} } }).includes('[OPTIONS:'));
    assert.ok(registeredContext.text({ session: { header: {} } }).includes('[OPTIONS:'));
    assert.equal(registeredSection.text({ session: { header: { origin: 'subagent' } } }), '');
    assert.equal(registeredContext.text({ session: { header: { origin: 'subagent' } } }), '');
    assert.equal(shouldInterceptLlmCallForSuggestions(fakeCtx, { sessionId: 'main-1' }, store), true);
    assert.equal(shouldInterceptLlmCallForSuggestions(fakeCtx, { sessionId: 'sub-1' }, store), false);
    assert.equal(shouldInterceptLlmCallForSuggestions(fakeCtx, { sessionId: 'main-1', purpose: 'session-title' }, store), false);

    // Save suggestions and verify via HTTP API GET bundle.
    await store.setPromptSuggestions('main-1', ['继续优化', '提交代码'], 'k1');
    let notified = 0;
    const handler = createHttpApiHandler(store, { onSettingsUpdated: () => { notified += 1; } });
    const getRes = await handler(new Request('http://localhost/api/dsh-side?sessionId=main-1'));
    const getJson = await getRes.json();
    assert.deepEqual(getJson.data.promptSuggestions.options, ['继续优化', '提交代码']);
    assert.equal(getJson.data.settings.promptSuggestionsEnabled, true);

    // Disable via settings.update.
    const updRes = await handler(new Request('http://localhost/api/dsh-side', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'settings.update', promptSuggestionsEnabled: false }),
    }));
    const updJson = await updRes.json();
    assert.equal(updJson.data.promptSuggestionsEnabled, false);
    assert.equal(notified, 1);
    assert.equal(registeredSection.text({ session: { header: {} } }), '');
    assert.equal(registeredContext.text({ session: { header: {} } }), '');
    assert.equal(shouldInterceptLlmCallForSuggestions(fakeCtx, { sessionId: 'main-1' }, store), false);

    const llmOpts = {
      messages: [{ role: 'user', content: [{ type: 'text', text: `${REWIND_MARKER_TEXT}${REWIND_MARKER_TEXT}真实问题` }] }],
    };
    assert.equal(stripRewindMarkersFromLlmOptions(llmOpts), true);
    assert.equal(llmOpts.messages[0].content[0].text, '真实问题');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PromptSuggestionsBar supports single-click instant send, Shift+Click multi-select into composer, darkened state, and ↑ send', async () => {
  function createReactHarness() {
    const states = [];
    const refs = [];
    let cursor = 0;
    let refCursor = 0;
    const React = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      memo: (fn) => fn,
      useState(init) {
        const idx = cursor++;
        if (!(idx in states)) states[idx] = typeof init === 'function' ? init() : init;
        const setter = (next) => {
          states[idx] = typeof next === 'function' ? next(states[idx]) : next;
        };
        return [states[idx], setter];
      },
      useRef(init) {
        const idx = refCursor++;
        if (!(idx in refs)) refs[idx] = { current: init };
        return refs[idx];
      },
      useMemo: (fn) => fn(),
      useCallback: (fn) => fn,
      useEffect: () => {},
    };
    const render = (Component, props) => {
      cursor = 0;
      refCursor = 0;
      return Component(props);
    };
    return { React, render };
  }
  function findAll(tree, predicate, out = []) {
    if (!tree || typeof tree !== 'object') return out;
    if (Array.isArray(tree)) {
      for (const item of tree) findAll(item, predicate, out);
      return out;
    }
    if (predicate(tree)) out.push(tree);
    if (tree.children) findAll(tree.children, predicate, out);
    return out;
  }

  const { React, render } = createReactHarness();
  const sent = [];
  let draftText = '';
  let enabled = true;
  const controller = {
    subscribe: () => () => {},
    refresh: async () => {},
    getPromptSuggestionsEnabled: () => enabled,
    setPromptSuggestionsEnabled: async (next) => { enabled = next; return next; },
    getPromptSuggestions: () => ({
      options: ['改回 still_true，并补上任务提示', '只把那条改回 still_true', '先不改'],
      sourceKey: 'turn-5',
      updatedAt: 1,
    }),
    clearPromptSuggestions: async () => {},
    sendSuggestionNow: async (sid, text) => {
      sent.push({ sid, text });
      return true;
    },
  };
  const { PromptSuggestionsBar, PromptSuggestionsSettingsRow } = createPromptSuggestionsComponents(React, null, {
    ctx: {},
    controller,
    translate: (k) => k,
  });

  const makeProps = (running = false) => ({
    sessionId: 'sess-sug',
    useSession: (sel) => sel({ running, removed: false, subagent: null }),
    useInput: (sel) => sel({ draft: draftText }),
    useChat: (sel) => sel({
      order: ['n1'],
      nodes: {
        get: () => ({
          kind: 'assistant-step',
          visibility: 'visible',
          anchorSeq: 5,
          data: { status: 'settled', turn: 1, step: 1, blocks: [{ kind: 'text', text: '完成。' }] },
        }),
      },
    }),
    inputActions: {
      setDraft: (next) => { draftText = next; },
    },
  });

  // Hidden while running.
  assert.equal(render(PromptSuggestionsBar, makeProps(true)), null);

  // Visible when idle: 3 SuggestionChip children.
  let tree = render(PromptSuggestionsBar, makeProps(false));
  let chips = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SuggestionChip');
  assert.equal(chips.length, 3);
  assert.equal(chips[0].props.isPicked, false);
  assert.equal(chips[0].props.multiActive, false);

  // Shift+Click first chip -> selects into composer and turns multiActive/picked true!
  chips[0].props.onSingleClick(chips[0].props.option, { shiftKey: true });
  assert.equal(draftText, '改回 still_true，并补上任务提示');

  tree = render(PromptSuggestionsBar, makeProps(false));
  chips = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SuggestionChip');
  assert.equal(chips[0].props.isPicked, true);
  assert.equal(chips[0].props.multiActive, true);

  // Click second chip while multiActive -> appends to composer!
  chips[1].props.onSingleClick(chips[1].props.option, { shiftKey: false });
  assert.equal(draftText, '改回 still_true，并补上任务提示，只把那条改回 still_true');

  tree = render(PromptSuggestionsBar, makeProps(false));
  chips = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SuggestionChip');
  assert.equal(chips[0].props.isPicked, true);
  assert.equal(chips[1].props.isPicked, true);
  assert.equal(chips[2].props.isPicked, false);

  // Click split ↑ send button on a picked chip -> sends combined composer text and clears draft!
  await chips[1].props.onSendNow(chips[1].props.option, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, '改回 still_true，并补上任务提示，只把那条改回 still_true');
  assert.equal(draftText, '');

  // Fresh instance: normal single click (no Shift) immediately sends single option!
  const harness2 = createReactHarness();
  const { PromptSuggestionsBar: Bar2 } = createPromptSuggestionsComponents(harness2.React, null, {
    ctx: {},
    controller,
    translate: (k) => k,
  });
  draftText = '';
  const tree2 = harness2.render(Bar2, makeProps(false));
  const chips2 = findAll(tree2, (n) => typeof n.type === 'function' && n.type.name === 'SuggestionChip');
  await chips2[2].props.onSingleClick(chips2[2].props.option, { shiftKey: false });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].text, '先不改');

  // Settings row toggles enabled flag.
  const harness3 = createReactHarness();
  const { PromptSuggestionsSettingsRow: Row } = createPromptSuggestionsComponents(harness3.React, null, {
    ctx: {},
    controller,
    translate: (k) => k,
  });
  const rowTree = harness3.render(Row, {});
  const sw = findAll(rowTree, (n) => n.type === 'button' && n.props.role === 'switch')[0];
  assert.equal(sw.props['aria-checked'], 'true');
  await sw.props.onClick();
  assert.equal(enabled, false);
});

test('extractLatestAssistantState survives session-switch reload, trailing metadata/system nodes, and still blocks stale turns', () => {
  // Empty chat snapshot while session is reloading after switching back must NOT block stored suggestions.
  const empty = extractLatestAssistantState({ order: [], nodes: new Map() });
  assert.equal(empty.endedWithAssistant, false);
  assert.equal(empty.blockedByChat, false);

  // Trailing non-blocking nodes (turn-tail, system-prompt update, inherited-history, command, compaction, context)
  // must not mask the settled assistant reply underneath.
  const withTrailingMeta = extractLatestAssistantState({
    order: ['u1', 'a1', 't1', 'sp1', 'cmd1', 'ih1'],
    nodes: new Map([
      ['u1', { kind: 'user', visibility: 'visible', anchorSeq: 1, data: {} }],
      ['a1', { kind: 'assistant-step', visibility: 'visible', anchorSeq: 2, data: { status: 'settled', turn: 1, step: 1, blocks: [{ kind: 'text', text: '搞定了' }] } }],
      ['t1', { kind: 'turn-tail', visibility: 'visible', anchorSeq: 3, data: {} }],
      ['sp1', { kind: 'system-prompt', visibility: 'visible', anchorSeq: 4, data: { message: { changes: [] } } }],
      ['cmd1', { kind: 'command', visibility: 'visible', anchorSeq: 5, data: { name: 'side' } }],
      ['ih1', { kind: 'inherited-history', visibility: 'visible', anchorSeq: 6, data: {} }],
    ]),
  });
  assert.equal(withTrailingMeta.endedWithAssistant, true);
  assert.equal(withTrailingMeta.blockedByChat, false);
  assert.equal(withTrailingMeta.text, '搞定了');
  assert.equal(isSameLatestAssistantState(withTrailingMeta, { ...withTrailingMeta }), true);

  // Newer user message, tool-call, error, max-tokens, or interrupted assistant-step MUST block stale suggestions.
  for (const kind of ['user', 'steering', 'tool-call', 'turn-error', 'turn-max-tokens']) {
    const res = extractLatestAssistantState({
      order: ['a1', 'tail'],
      nodes: new Map([
        ['a1', { kind: 'assistant-step', visibility: 'visible', anchorSeq: 2, data: { status: 'settled', turn: 1, step: 1, blocks: [{ kind: 'text', text: 'old' }] } }],
        ['tail', { kind, visibility: 'visible', anchorSeq: 5, data: {} }],
      ]),
    });
    assert.equal(res.blockedByChat, true, `kind=${kind} must block stale suggestions`);
  }
  const interrupted = extractLatestAssistantState({
    order: ['a1'],
    nodes: new Map([
      ['a1', { kind: 'assistant-step', visibility: 'visible', anchorSeq: 2, data: { status: 'interrupted', turn: 2, step: 1, blocks: [] } }],
    ]),
  });
  assert.equal(interrupted.blockedByChat, true);
});

test('PromptSuggestionsBar keeps suggestions visible across session switch-back, undefined subagent, and queued refresh', async () => {
  const states = [];
  const refs = [];
  let cursor = 0;
  let refCursor = 0;
  const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    memo: (fn) => fn,
    useState(init) {
      const idx = cursor++;
      if (!(idx in states)) states[idx] = typeof init === 'function' ? init() : init;
      return [states[idx], (next) => { states[idx] = typeof next === 'function' ? next(states[idx]) : next; }];
    },
    useRef(init) {
      const idx = refCursor++;
      if (!(idx in refs)) refs[idx] = { current: init };
      return refs[idx];
    },
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useEffect: () => {},
  };
  const render = (Component, props) => {
    cursor = 0;
    refCursor = 0;
    return Component(props);
  };
  const findAll = (tree, pred, out = []) => {
    if (!tree || typeof tree !== 'object') return out;
    if (Array.isArray(tree)) {
      for (const x of tree) findAll(x, pred, out);
      return out;
    }
    if (pred(tree)) out.push(tree);
    if (tree.children) findAll(tree.children, pred, out);
    return out;
  };

  const controller = {
    subscribe: () => () => {},
    refresh: async () => {},
    getPromptSuggestionsEnabled: () => true,
    getPromptSuggestions: (sid) => (sid === 'sess-a'
      ? { options: ['选项A1', '选项A2'], sourceKey: 'llm-a', updatedAt: 1 }
      : null),
  };
  const { PromptSuggestionsBar } = createPromptSuggestionsComponents(React, null, {
    ctx: {},
    controller,
    translate: (k) => k,
  });

  let seenSelector = null;
  let seenEq = null;
  const emptySnapshot = { order: [], nodes: new Map() };

  // Session snapshot with undefined subagent + empty chat snapshot during switch-back reload:
  // suggestions must stay visible and useChat must receive stable selector + comparator.
  const tree = render(PromptSuggestionsBar, {
    sessionId: 'sess-a',
    useSession: (sel) => sel({ running: false, removed: false, openState: 'loading' }),
    useInput: (sel) => sel({ draft: '' }),
    useChat: (sel, eq) => {
      seenSelector = sel;
      seenEq = eq;
      return sel(emptySnapshot);
    },
    inputActions: {},
  });
  assert.equal(seenSelector, extractLatestAssistantState);
  assert.equal(seenEq, isSameLatestAssistantState);
  const chips = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SuggestionChip');
  assert.equal(chips.length, 2, 'stored suggestions must remain visible while chat snapshot reloads on session switch-back');

  // When chat snapshot explicitly shows a newer user message, suggestions hide.
  const blockedTree = render(PromptSuggestionsBar, {
    sessionId: 'sess-a',
    useSession: (sel) => sel({ running: false, removed: false, subagent: null, openState: 'open' }),
    useInput: (sel) => sel({ draft: '' }),
    useChat: (sel) => sel({
      order: ['u-new'],
      nodes: new Map([['u-new', { kind: 'user', visibility: 'visible', anchorSeq: 99, data: {} }]]),
    }),
    inputActions: {},
  });
  assert.equal(blockedTree, null);

  // Queued refresh coalescing: a forced refresh arriving during an in-flight fetch runs once after completion.
  const prevFetch = globalThis.fetch;
  let callCount = 0;
  let releaseFirst = null;
  globalThis.fetch = () => {
    callCount += 1;
    if (callCount === 1) {
      return new Promise((resolve) => {
        releaseFirst = () => resolve({
          ok: true,
          json: async () => ({
            ok: true,
            data: { sessionId: 'sess-q', annotations: [], parentAnnotations: [], sideChats: [], forkInfo: null, hiddenTurns: [], promptSuggestions: null },
          }),
        });
      });
    }
    return Promise.resolve({
      ok: true,
      json: async () => ({
        ok: true,
        data: {
          sessionId: 'sess-q',
          annotations: [],
          parentAnnotations: [],
          sideChats: [],
          forkInfo: null,
          hiddenTurns: [],
          promptSuggestions: { options: ['补拉到的建议'], sourceKey: 'llm-q2', updatedAt: 2 },
        },
      }),
    });
  };
  try {
    const ctrl = new SideClientController({});
    const p1 = ctrl.refresh('sess-q');
    await ctrl.refresh('sess-q', { force: true });
    releaseFirst();
    await p1;
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(callCount, 2, 'forced refresh during in-flight load must trigger a follow-up fetch');
    assert.deepEqual(ctrl.getPromptSuggestions('sess-q')?.options, ['补拉到的建议']);
    ctrl.dispose();
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('appendTailOptionsReminderToLlmOptions injects transient reminder on multi-step turns without mutating earlier messages', () => {
  const turnStartUser = {
    role: 'user',
    content: [{ type: 'text', text: '<system-reminder>Follow-up suggestions are enabled: [OPTIONS: A | B]</system-reminder>\nDo review' }],
  };
  const step1Assistant = { role: 'assistant', content: [{ type: 'tool-call', name: 'bash' }] };
  const step1Tool = { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] };
  const step2Assistant = { role: 'assistant', content: [{ type: 'tool-call', name: 'wait_agent' }] };
  const subagentNotice = { role: 'user', content: [{ type: 'text', text: 'Background subagent finished.' }] };

  // Single-step turn (1 assistant step since reminder) -> untouched
  const shortOpts = { messages: [turnStartUser, step1Assistant, step1Tool] };
  assert.equal(appendTailOptionsReminderToLlmOptions(shortOpts), false);
  assert.equal(shortOpts.messages[2].content.length, 1);

  // Multi-step turn (2+ assistant steps since reminder, ending with subagent user notice) -> appends tail reminder cleanly
  const longOpts = { messages: [turnStartUser, step1Assistant, step1Tool, step2Assistant, subagentNotice] };
  assert.equal(appendTailOptionsReminderToLlmOptions(longOpts), true);
  assert.equal(subagentNotice.content.length, 1, 'original message object must not be mutated');
  assert.equal(longOpts.messages[0], turnStartUser, 'earlier messages must remain identical references for prefix cache');
  assert.equal(longOpts.messages[4].content.length, 2);
  assert.match(longOpts.messages[4].content[1].text, /<system-reminder>[\s\S]*\[OPTIONS:/);

  // Idempotent if called again on already-reminded tail
  assert.equal(appendTailOptionsReminderToLlmOptions(longOpts), false);

  // Also works when last message is a tool result after >=2 assistant steps
  const toolTailOpts = {
    messages: [turnStartUser, step1Assistant, step1Tool, step2Assistant, { role: 'tool', toolCallId: 'c2', content: [{ type: 'text', text: 'done' }] }],
  };
  assert.equal(appendTailOptionsReminderToLlmOptions(toolTailOpts), true);
  assert.equal(toolTailOpts.messages[4].content.length, 2);
  assert.match(toolTailOpts.messages[4].content[1].text, /\[OPTIONS:/);

  // DSH 0.4.0 deep-frozen llm/stream options must return false without throwing
  const frozenOpts = Object.freeze({
    messages: Object.freeze([turnStartUser, step1Assistant, step1Tool, step2Assistant, subagentNotice]),
  });
  assert.equal(appendTailOptionsReminderToLlmOptions(frozenOpts), false);
});

test('registerPromptSuggestionsPreStepReminder injects reminder via agent/pre-step on multi-step turns and never resurrects finished turns', async () => {
  const listeners = new Map();
  const fakeCtx = {
    on(event, fn) {
      listeners.set(event, fn);
      return () => { listeners.delete(event); };
    },
  };
  let enabled = true;
  const fakeStore = { isPromptSuggestionsEnabledSync: () => enabled };
  const dispose = registerPromptSuggestionsPreStepReminder(fakeCtx, fakeStore, { minAssistantSteps: 2 });
  const preStep = listeners.get('agent/pre-step');
  assert.equal(typeof preStep, 'function');

  const turnStart = { role: 'user', content: [{ type: 'text', text: '<system-reminder>[OPTIONS: A | B]</system-reminder>\nTask' }] };
  const a1 = { role: 'assistant', content: [{ type: 'tool-call', name: 'bash' }] };
  const t1 = { role: 'tool', content: [{ type: 'text', text: 'ok' }] };
  const a2 = { role: 'assistant', content: [{ type: 'tool-call', name: 'read' }] };
  const t2 = { role: 'tool', content: [{ type: 'text', text: 'file' }] };

  const makeAgent = (derived, header = {}) => ({
    id: 'sess-main',
    session: { id: 'sess-main', header, deriveMessages: () => derived },
  });

  // 1. Step 1 is skipped (handled by systemPrompt.context).
  const resStep1 = await preStep(
    { agent: makeAgent([turnStart, a1, t1, a2, t2]), step: 1, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] }),
  );
  assert.equal(resStep1.messages.length, 1);

  // 2. Step 3 after 2 assistant steps + trailing tool result -> injects reminder!
  const resStep3 = await preStep(
    { agent: makeAgent([turnStart, a1, t1, a2, t2]), step: 3, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );
  assert.equal(resStep3.messages.length, 1);
  assert.equal(resStep3.messages[0].source.kind, PROMPT_SUGGESTIONS_PRESTEP_SOURCE_KIND);
  assert.match(resStep3.messages[0].content[0].text, /<system-reminder>[\s\S]*\[OPTIONS:/);

  // 3. Turn stopping (empty decision.messages AND last derived message is assistant, NOT tool) -> MUST NOT inject!
  const resStopping = await preStep(
    { agent: makeAgent([turnStart, a1, t1, a2]), step: 3, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );
  assert.equal(resStopping.messages.length, 0, 'must never resurrect a completed turn with no tool result');

  // 4. Subagent session and disabled toggle -> skipped cleanly.
  const resSub = await preStep(
    { agent: makeAgent([turnStart, a1, t1, a2, t2], { origin: 'subagent' }), step: 3, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );
  assert.equal(resSub.messages.length, 0);

  enabled = false;
  const resDisabled = await preStep(
    { agent: makeAgent([turnStart, a1, t1, a2, t2]), step: 3, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );
  assert.equal(resDisabled.messages.length, 0);
  dispose();
});
