import assert from 'node:assert/strict';
import test from 'node:test';
import { createEditSkillPicker, editSkillKeyAction } from '../src/client/edit-skill-picker.js';
import { computeSkillMenuLayout } from '../src/client/editable-user-node.js';
import { SideClientController } from '../src/client/api-client.js';
import { formatAttachedAnnotationsForSend, matchAttachedAnnotationsBlock } from '../src/shared/review-formatter.js';

const skills = ['side-notes', 'eli5', 'edit-list', 'edit-log'].map(name => ({ name, description: name, modelInvocable: name !== 'eli5' }));

// Drive the same completion object used by the inline textarea, not the main composer.
function setup(list = async () => ({ ok: true, value: { skills } })) {
  const ctx = { get: key => key === 'remote.skills' ? { list } : undefined };
  const states = [];
  const picker = createEditSkillPicker(ctx, 'side-session', state => states.push(state));
  return { picker, states };
}

test('typing / in the rewrite draft shows this session’s skills; picking only edits the caret span', async () => {
  const requests = [];
  const { picker, states } = setup(async (request, signal) => {
    requests.push(request);
    assert.ok(signal instanceof AbortSignal);
    return { ok: true, value: { skills } };
  });
  await picker.track('请用 / 再解释', 4, 4);
  assert.deepEqual(states.at(-1).items, skills);
  await picker.track('请用 /EL 再解释', 6, 6);
  assert.deepEqual(requests, [{ sessionId: 'side-session' }]);
  assert.deepEqual(states.at(-1).items.map(x => x.name), ['eli5', 'edit-list', 'edit-log']);
  assert.equal(states.at(-1).items[0].modelInvocable, false, 'user-only skills are valid picks');
  picker.move(1);
  assert.equal(states.at(-1).index, 1);
  assert.deepEqual(picker.pick(1, '请用 /EL 再解释', 6, 6), { text: '请用 /edit-list 再解释', caret: 14 });
  assert.equal(states.at(-1).status, 'closed');
});

test('a literal skill token survives rewind and resend, including a second skill and a note prefix', async () => {
  const sent = [];
  const session = { sessionId: 'side-session' };
  const controller = new SideClientController({ sessions: { binding: id => id === session.sessionId && { session } } });
  controller._post = async body => { assert.equal(body.action, 'session.rewind'); return { hiddenTurns: [3] }; };
  controller.setConversation({ sendSession(...args) { sent.push(args); return { kind: 'success' }; } });
  const original = formatAttachedAnnotationsForSend([{ selectedText: '原文', comment: '保留这段' }], '/eli5 然后 /ed', { locale: 'zh' });
  const split = matchAttachedAnnotationsBlock(original, 0).end;
  const draft = original.slice(split);
  const prefix = original.slice(0, split);
  const { picker } = setup();
  await picker.track(draft, draft.length, draft.length);
  const edit = picker.pick(0, draft, draft.length, draft.length);
  assert.equal(sent.length, 0);
  await controller.rewindAndResend(session.sessionId, { targetTurn: 3, newText: prefix + edit.text });
  assert.deepEqual(sent, [[session, prefix + '/eli5 然后 /edit-list', [], 'queue']]);
});

test('normal prose, URLs, paths, and noncollapsed selections leave the editor alone', async () => {
  const { picker, states } = setup();
  for (const text of ['普通正文', 'https://docs.example/eli', '1/2', '/usr/bin', './eli', '//eli']) {
    await picker.track(text, text.length, text.length);
  }
  await picker.track('/usr/bin', 2, 2);
  await picker.track('/eli', 2, 3);
  assert.equal(states.length, 0, 'no catalog request or menu for ordinary edits');

  const text = '原文\n（/el）';
  const caret = text.indexOf('）');
  await picker.track(text, caret, caret);
  assert.equal(picker.pick(0, text, 0, 0), null, 'a stale click must not replace text at another caret');
  assert.deepEqual(picker.pick(0, text, caret, caret), { text: '原文\n（ /eli5 ）', caret: '原文\n（ /eli5 '.length });
  await picker.track('/el\n下一行', 3, 3);
  assert.deepEqual(picker.pick(0, '/el\n下一行', 3, 3), { text: '/eli5 \n下一行', caret: 6 });
  await picker.track('/no-matches', 11, 11);
  assert.equal(states.at(-1).status, 'ready');
  assert.deepEqual(states.at(-1).items, []);
  assert.equal(picker.pick(0, '/no-matches', 11, 11), null);
});

test('editor keys choose a skill, not a resend; loading and IME never swallow intentional newlines', () => {
  const ready = { status: 'ready', items: skills };
  const key = (name, menu = ready, modifiers = {}) => editSkillKeyAction({ key: name, ...modifiers }, menu, false);
  for (const name of ['Enter', 'Tab']) assert.equal(key(name), 'pick');
  assert.equal(key('ArrowDown'), 'next');
  assert.equal(key('ArrowUp'), 'previous');
  assert.equal(key('Escape'), 'dismiss');
  assert.equal(key('Escape', { status: 'closed' }), 'cancel');
  assert.equal(key('Enter', { status: 'loading' }), 'wait');
  assert.equal(key('Enter', ready, { shiftKey: true }), undefined);
  assert.equal(key('Enter', { status: 'loading' }, { shiftKey: true }), undefined);
  for (const menu of [{ status: 'closed' }, { status: 'error' }, { status: 'ready', items: [] }]) {
    assert.equal(key('Enter', menu), undefined);
    assert.equal(key('Tab', menu), undefined);
  }
  for (const modifier of ['metaKey', 'ctrlKey']) assert.equal(key('Enter', ready, { [modifier]: true }), 'save');
  for (const name of ['Enter', 'Tab', 'Escape', 'ArrowDown']) {
    assert.equal(editSkillKeyAction({ key: name, metaKey: true }, ready, true), undefined);
    assert.equal(key(name, ready, { nativeEvent: { keyCode: 229 } }), undefined);
  }
});

test('a slow catalog serves the latest query, not a stale or dismissed menu', async () => {
  let resolve;
  const { picker, states } = setup(() => new Promise(done => { resolve = done; }));
  const first = picker.track('/', 1, 1);
  assert.equal(states.at(-1).status, 'loading');
  picker.track('/ED', 3, 3);
  resolve({ ok: true, value: { skills } });
  await first;
  assert.deepEqual(states.at(-1).items.map(x => x.name), ['edit-list', 'edit-log']);
  picker.move(-1);
  assert.equal(states.at(-1).index, 1);
  picker.highlight(0);
  assert.equal(states.at(-1).index, 0);
  picker.dismiss();
  await picker.track('/ED', 3, 3);
  assert.equal(states.at(-1).status, 'closed');
  await picker.track('/edi', 4, 4);
  assert.equal(states.at(-1).status, 'ready');
});

test('a late reply cannot reopen a closed editor or leak its session’s candidates', async () => {
  for (const action of ['dismiss', 'dispose']) {
    let resolve, signal;
    const { picker, states } = setup((_, abortSignal) => {
      signal = abortSignal;
      return new Promise(done => { resolve = done; });
    });
    const opened = picker.track('/', 1, 1);
    picker[action]();
    const count = states.length;
    resolve({ ok: true, value: { skills } });
    await opened;
    assert.equal(signal.aborted, action === 'dispose');
    assert.equal(states.length, count);
    assert.equal(picker.pick(0, '/', 1, 1), null);
  }
});

test('catalog failure is recoverable; a missing catalog never prevents plain resend', async () => {
  let requests = 0;
  const { picker, states } = setup(() => ++requests === 1 ? { ok: false } : { ok: true, value: { skills: [] } });
  await picker.track('/', 1, 1);
  assert.equal(states.at(-1).status, 'error');
  await picker.track('/a', 2, 2);
  assert.equal(states.at(-1).status, 'ready');
  assert.deepEqual(states.at(-1).items, []);

  const submissions = [];
  const session = { prompt: (...args) => { submissions.push(args); return { ok: true }; } };
  const ctx = { sessions: { binding: () => ({ session }) } };
  const missing = createEditSkillPicker(ctx, 'main', state => states.push(state));
  await missing.track('/', 1, 1);
  assert.equal(states.at(-1).status, 'error');
  const controller = new SideClientController(ctx);
  controller._post = async () => ({ hiddenTurns: [1] });
  await controller.rewindAndResend('main', { targetTurn: 1, newText: 'plain text' });
  await controller.rewindAndResend('main', { targetTurn: 2, newText: '请用 /eli5' });
  assert.deepEqual(submissions, [
    [[{ type: 'text', text: 'plain text' }], 'queue'],
    [[{ type: 'text', text: '请用 /eli5' }], 'queue'],
  ]);
});

test('computeSkillMenuLayout flips upward near the bottom composer and stays downward near the top', () => {
  const nearBottom = computeSkillMenuLayout(
    { left: 260, top: 520, bottom: 650, width: 640 },
    { top: 56, bottom: 680, width: 1280, height: 800 },
  );
  assert.equal(nearBottom.placement, 'top');
  assert.equal(nearBottom.bottom, 800 - 520 + 6);
  assert.ok(nearBottom.maxHeight >= 180 && nearBottom.maxHeight <= 240);

  const nearTop = computeSkillMenuLayout(
    { left: 260, top: 80, bottom: 190, width: 640 },
    { top: 56, bottom: 680, width: 1280, height: 800 },
  );
  assert.equal(nearTop.placement, 'bottom');
  assert.equal(nearTop.top, 196);
  assert.equal(nearTop.maxHeight, 240);
});
