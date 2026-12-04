import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSideChatAddress,
  parseSideChatAddress,
} from '../src/shared/constants.js';
import {
  buildTextAnchor,
  locateTextAnchor,
} from '../src/shared/text-anchor.js';
import {
  formatAttachedAnnotationsForSend,
  formatBatchReviewPrompt,
  formatBlockquote,
  formatSideChatSnippetPrompt,
  formatSingleAnnotationPrompt,
  matchAttachedAnnotationsBlock,
} from '../src/shared/review-formatter.js';
import {
  analyzeSideChatHistory,
  buildForkContextSummary,
  buildForkTitle,
  chooseForkStrategy,
  summarizeSessionEventsForFork,
} from '../src/shared/fork-context.js';
import { findMatchesInText } from '../src/shared/find-matches.js';

test('buildSideChatAddress and parseSideChatAddress round-trip cleanly and reject invalid URIs', () => {
  const addr = buildSideChatAddress({
    sideSessionId: 'session-child/1',
    parentSessionId: 'session-main-0',
    forkAtSeq: 42,
  });
  const parsed = parseSideChatAddress(addr);
  assert.deepEqual(parsed, {
    sideSessionId: 'session-child/1',
    parentSessionId: 'session-main-0',
    forkAtSeq: 42,
  });

  assert.equal(parseSideChatAddress('dsh-resource://other/session/abc'), undefined);
  assert.equal(parseSideChatAddress('dsh-resource://dsh-side-chat/session/abc?forkAtSeq=-1'), undefined);
  assert.equal(parseSideChatAddress('dsh-resource://dsh-side-chat/wrong/abc'), undefined);
  assert.equal(parseSideChatAddress('not a url'), undefined);
});

test('text-anchor disambiguates repeated text using prefix/suffix context and supports whitespace fallback', () => {
  const doc = 'Alpha foo bar target text one. Beta baz qux target text two.';
  const secondIdx = doc.lastIndexOf('target text');
  const anchor = buildTextAnchor(doc, secondIdx, secondIdx + 'target text'.length, { sourceKind: 'code' });

  const located = locateTextAnchor(doc, anchor);
  assert.ok(located);
  assert.equal(located.start, secondIdx);
  assert.equal(located.end, secondIdx + 'target text'.length);
  assert.equal(located.strategy, 'exact-context');

  const reformattedDoc = 'Alpha foo\n   bar   target\n  text   one.';
  const fallback = locateTextAnchor(reformattedDoc, { exact: 'target text', prefix: '', suffix: '' });
  assert.ok(fallback);
  assert.equal(fallback.strategy, 'normalized');
  assert.match(reformattedDoc.slice(fallback.start, fallback.end), /target\s+text/);

  assert.equal(locateTextAnchor(doc, { exact: 'nonexistent phrase' }), null);
});

test('review-formatter produces Codex-style blockquotes and filters open items by default', () => {
  assert.equal(formatBlockquote('line 1\n\nline 3'), '> line 1\n>\n> line 3');

  const annotations = [
    { id: '1', selectedText: 'const x = 1;', comment: '请改成 const x = 2', tag: 'fix', status: 'open' },
    { id: '2', selectedText: 'done part', comment: '已经修好了', tag: 'note', status: 'resolved' },
    { id: '3', selectedText: 'retry()', comment: '这里超时怎么处理？', tag: 'question', status: 'open' },
  ];

  const batchZh = formatBatchReviewPrompt(annotations, { locale: 'zh' });
  assert.match(batchZh, /2 条行内注释/);
  assert.match(batchZh, /\[修改建议\]/);
  assert.match(batchZh, /\[疑问\]/);
  assert.doesNotMatch(batchZh, /done part/);

  const singleEn = formatSingleAnnotationPrompt(annotations[0], { locale: 'en' });
  assert.match(singleEn, /\[Fix request\]/);
  assert.match(singleEn, /> const x = 1;/);

  const snippetPrompt = formatSideChatSnippetPrompt('fn main()', '', { locale: 'zh' });
  assert.match(snippetPrompt, /> fn main\(\)/);
  assert.match(snippetPrompt, /请结合上下文/);

  const attached = formatAttachedAnnotationsForSend([
    {
      id: 'a1',
      selectedText: '、归档读回及',
      comment: '热死人',
      tag: 'comment',
      anchor: { prefix: '包含数据清洗', suffix: '离线校验流程', label: '助手回复 · 存储设计' },
    },
  ], '请按注释修改', { locale: 'zh' });
  assert.match(attached, /\[附带 1 条注释\]/);
  assert.match(attached, /助手回复 · 存储设计/);
  assert.match(attached, /所选文本：\n> 、归档读回及/);
  assert.match(attached, /周边上下文：…包含数据清洗【、归档读回及】离线校验流程…/);
  assert.match(attached, /用户评论：热死人/);
  assert.match(attached, /请按注释修改$/);

  const matched = matchAttachedAnnotationsBlock(attached, 0);
  assert.ok(matched);
  assert.equal(matched.start, 0);
  assert.equal(attached.slice(matched.end), '请按注释修改');
  assert.equal(matched.data.count, 1);
  assert.equal(matched.data.items[0].selectedText, '、归档读回及');
  assert.equal(matched.data.items[0].comment, '热死人');

  // Legacy already-sent block (without HTML comment delimiters) should also fold cleanly!
  const legacyMsg = '[附带 1 条注释]\n\n1. (助手回复)\n所选文本：\n> 改写功能\n用户评论：直接撕掉\n\n你觉得呢';
  const legacyHit = matchAttachedAnnotationsBlock(legacyMsg, 0);
  assert.ok(legacyHit);
  assert.equal(legacyMsg.slice(legacyHit.end), '你觉得呢');
  assert.equal(legacyHit.data.count, 1);
  assert.equal(legacyHit.data.items[0].comment, '直接撕掉');

  assert.equal(matchAttachedAnnotationsBlock('普通消息不包含注释', 0), undefined);
});

test('fork-context selects completed-turn, open-turn, or fresh-blank strategies accurately', () => {
  const completedEntries = [
    { type: 'event', event: { type: 'turn/start', seq: 0 } },
    { type: 'event', event: { type: 'user/message', seq: 1 } },
    { type: 'event', event: { type: 'assistant/message', seq: 2 } },
    { type: 'event', event: { type: 'turn/end', seq: 3 } },
    { type: 'transient', event: { type: 'assistant/live-chunk', seq: 4 } },
  ];
  const s1 = chooseForkStrategy(completedEntries);
  assert.equal(s1.mode, 'completed-turn');
  assert.equal(s1.atSeq, undefined);
  assert.equal(s1.inheritedTurnCount, 1);
  assert.equal(s1.inheritedEventCount, 4);

  const openOnlyEntries = [
    { type: 'event', event: { type: 'turn/start', seq: 0 } },
    { type: 'event', event: { type: 'user/message', seq: 1 } },
  ];
  const s2 = chooseForkStrategy(openOnlyEntries);
  assert.equal(s2.mode, 'open-turn');
  assert.equal(s2.atSeq, 1);
  assert.equal(s2.inheritedEventCount, 2);

  const blank = chooseForkStrategy([]);
  assert.equal(blank.mode, 'fresh-blank');
  assert.equal(summarizeSessionEventsForFork([]).durableCount, 0);

  assert.equal(buildForkTitle('排查登录问题', 0, 'zh'), '侧边聊天');
  assert.equal(buildForkTitle('排查登录问题', 1, 'zh'), '侧边聊天 #2');
  assert.match(buildForkContextSummary({ forkMode: 'completed-turn', inheritedTurnCount: 3, forkAtSeq: 18 }, 'zh'), /3 轮对话上下文/);
  assert.match(buildForkContextSummary({ forkMode: 'fresh-blank' }, 'en'), /blank parent/i);

  const sideEntries = [
    { type: 'event', event: { type: 'turn/start', seq: 1, data: { turn: 1 } } },
    { type: 'event', event: { type: 'turn/end', seq: 4, data: { turn: 1 } } },
    { type: 'event', event: { type: 'turn/start', seq: 5, data: { turn: 2 } } },
    { type: 'event', event: { type: 'turn/end', seq: 8, data: { turn: 2 } } },
    { type: 'event', event: { type: 'session/end-seed', seq: 9, data: { inherited: true } } },
  ];
  const beforeAsk = analyzeSideChatHistory(sideEntries);
  assert.deepEqual(beforeAsk.inheritedTurns, [1, 2]);
  assert.equal(beforeAsk.hasNewTurns, false);

  const afterAsk = analyzeSideChatHistory([
    ...sideEntries,
    { type: 'event', event: { type: 'turn/start', seq: 10, data: { turn: 3 } } },
  ]);
  assert.deepEqual(afterAsk.inheritedTurns, [1, 2]);
  assert.deepEqual(afterAsk.newTurns, [3]);
  assert.equal(afterAsk.hasNewTurns, true);
});

test('findMatchesInText handles case-insensitive, case-sensitive, CJK, and maxMatches cleanly', () => {
  const ci = findMatchesInText('DeepSeek harness deepseek DSH', 'deepseek');
  assert.deepEqual(ci, [{ start: 0, end: 8 }, { start: 17, end: 25 }]);

  const cs = findMatchesInText('DeepSeek harness deepseek DSH', 'DeepSeek', { caseSensitive: true });
  assert.deepEqual(cs, [{ start: 0, end: 8 }]);

  const cjk = findMatchesInText('侧边聊天支持搜索，搜索很快', '搜索');
  assert.deepEqual(cjk, [{ start: 6, end: 8 }, { start: 9, end: 11 }]);

  const capped = findMatchesInText('aaaaaaa', 'a', { maxMatches: 3 });
  assert.equal(capped.length, 3);
  assert.deepEqual(findMatchesInText('hello', ''), []);
});
