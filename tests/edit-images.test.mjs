import assert from 'node:assert/strict';
import test from 'node:test';
import { SideClientController, uint8ArrayToBase64 } from '../src/client/api-client.js';
import {
  createEditableUserMessageNodeView,
  extractEditableImages,
} from '../src/client/editable-user-node.js';

const IMG_A = {
  attachmentId: 'att-aaa',
  mediaType: 'image/png',
  bytes: 4,
  width: 2,
  height: 2,
  name: 'shot-1.png',
};

const IMG_B = {
  attachmentId: 'att-bbb',
  mediaType: 'image/jpeg',
  bytes: 3,
  width: 4,
  height: 4,
  name: 'shot-2.jpg',
};

test('extractEditableImages preserves order and assigns distinct keys even for duplicate attachmentIds', () => {
  const content = [
    { type: 'image', attachment: IMG_A },
    { type: 'file', attachment: { attachmentId: 'file-1', name: 'doc.pdf', bytes: 100 } },
    { type: 'text', text: 'hello' },
    { type: 'image', attachment: IMG_A },
    { type: 'image', attachment: IMG_B },
  ];
  const items = extractEditableImages(content);
  assert.equal(items.length, 3);
  assert.deepEqual(items.map((x) => x.attachment), [IMG_A, IMG_A, IMG_B]);
  assert.equal(new Set(items.map((x) => x.key)).size, 3, 'duplicate attachments must have distinct editor keys');
});

test('uint8ArrayToBase64 encodes binary data canonically including subarrays and large buffers', () => {
  const raw = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(uint8ArrayToBase64(raw), Buffer.from(raw).toString('base64'));
  const slice = raw.subarray(2, 6);
  assert.equal(uint8ArrayToBase64(slice), Buffer.from(slice).toString('base64'));
  const large = new Uint8Array(100_000);
  for (let i = 0; i < large.length; i += 1) large[i] = i & 0xff;
  assert.equal(uint8ArrayToBase64(large), Buffer.from(large).toString('base64'));
});

test('rewindAndResend stages kept images via fileUpload before rewinding and sends receipt parts + text', async () => {
  const events = [];
  const prompts = [];
  const uploads = [];
  const session = {
    sessionId: 'sess-img',
    getSnapshot: () => ({ subagent: null }),
    async readAttachment(att) {
      events.push(`read:${att.attachmentId}`);
      return { ok: true, value: { attachment: att, data: new Uint8Array([1, 2, 3, 4]) } };
    },
    async prompt(content, mode) {
      events.push('prompt');
      prompts.push({ content, mode });
      return { ok: true, value: { accepted: true } };
    },
  };
  const fileUpload = {
    async uploadImage(sid, blob, mediaType, name) {
      events.push(`upload:${name}`);
      uploads.push({ sid, size: blob.size, mediaType, name });
      return { ok: true, value: { receiptId: `rcpt-${uploads.length}` } };
    },
  };
  const ctx = {
    get: (key) => (key === 'fileUpload' ? fileUpload : undefined),
    sessions: { binding: (id) => (id === 'sess-img' ? { session } : undefined) },
  };
  const controller = new SideClientController(ctx);
  controller._post = async (body) => {
    events.push(`post:${body.action}`);
    return { hiddenTurns: [2] };
  };

  await controller.rewindAndResend('sess-img', {
    targetTurn: 2,
    newText: 'updated caption',
    keptImages: [IMG_A, IMG_B],
  });

  assert.deepEqual(events, [
    'read:att-aaa',
    'upload:shot-1.png',
    'read:att-bbb',
    'upload:shot-2.jpg',
    'post:session.rewind',
    'prompt',
  ]);
  assert.deepEqual(prompts, [{
    mode: 'queue',
    content: [
      { type: 'file', receiptId: 'rcpt-1' },
      { type: 'file', receiptId: 'rcpt-2' },
      { type: 'text', text: 'updated caption' },
    ],
  }]);
});

test('rewindAndResend uses inline base64 image parts for subagent continuations or when fileUpload is unavailable', async () => {
  const prompts = [];
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const session = {
    sessionId: 'sub-1',
    getSnapshot: () => ({ subagent: { address: { mode: 'continuable', childSessionId: 'sub-1' } } }),
    async readAttachment(att) {
      return { ok: true, value: { attachment: att, data: bytes } };
    },
    async prompt(content, mode) {
      prompts.push({ content, mode });
      return { ok: true, value: { accepted: true } };
    },
  };
  let uploadCalled = false;
  const ctx = {
    get: (key) => (key === 'fileUpload' ? { uploadImage: () => { uploadCalled = true; } } : undefined),
    sessions: { binding: () => ({ session }) },
  };
  const controller = new SideClientController(ctx);
  controller._post = async () => ({ hiddenTurns: [1] });

  await controller.rewindAndResend('sub-1', {
    targetTurn: 1,
    newText: '   ',
    keptImages: [IMG_A],
  });

  assert.equal(uploadCalled, false, 'subagent continuations must send inline image parts, not file receipts');
  assert.deepEqual(prompts, [{
    mode: 'queue',
    content: [{
      type: 'image',
      mediaType: 'image/png',
      data: Buffer.from(bytes).toString('base64'),
      name: 'shot-1.png',
    }],
  }]);
});

test('rewindAndResend aborts BEFORE rewinding if reading or uploading a kept image fails', async () => {
  let rewindCalled = false;
  const session = {
    sessionId: 'sess-fail',
    async readAttachment() {
      return { ok: false, error: { code: 'session/attachment-invalid', message: 'Attachment missing' } };
    },
    async prompt() {
      return { ok: true };
    },
  };
  const controller = new SideClientController({
    sessions: { binding: () => ({ session }) },
  });
  controller._post = async () => {
    rewindCalled = true;
    return { hiddenTurns: [1] };
  };

  await assert.rejects(
    () => controller.rewindAndResend('sess-fail', {
      targetTurn: 1,
      newText: 'try edit',
      keptImages: [IMG_A],
    }),
    /Attachment missing/,
  );
  assert.equal(rewindCalled, false, 'must never rewind the session when image preparation fails');

  await assert.rejects(
    () => controller.rewindAndResend('sess-fail', {
      targetTurn: 1,
      newText: '   ',
      keptImages: [],
    }),
    /must not be empty/,
  );
});

test('EditableUserMessageNodeView preserves images, lets user remove one via ×, and allows editing image-only messages', async () => {
  // Minimal stateful React harness to drive hook transitions without a DOM.
  function createReactHarness() {
    let states = [];
    let refs = [];
    let cursor = 0;
    let refCursor = 0;
    const React = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      memo: (fn) => fn,
      useId: () => 'test-id',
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
      useLayoutEffect: () => {},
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
  const calls = [];
  const controller = {
    getHiddenTurns: () => [],
    async rewindAndResend(sessionId, payload) {
      calls.push({ sessionId, payload });
      return { hiddenTurns: [1] };
    },
  };
  const View = createEditableUserMessageNodeView(React, {
    ctx: {},
    controller,
    translate: (key) => key,
  });

  // Image-only message with two images (one duplicated): edit button must still be shown.
  const props = {
    sessionId: 'sess-ui',
    node: {
      location: { turn: 1 },
      data: {
        seq: 2,
        content: [
          { type: 'image', attachment: IMG_A },
          { type: 'image', attachment: IMG_A },
          { type: 'image', attachment: IMG_B },
        ],
      },
    },
    renderFactorySlot: () => null,
    loadImage: Object.assign(async () => 'blob:mock', { peek: (att) => `blob:${att.attachmentId}` }),
    useSession: (sel) => sel({ running: false, removed: false, subagent: null }),
    useChat: (sel) => sel({ timeline: { turnOrder: [1] } }),
  };

  let tree = render(View, props);
  const editBtns = findAll(tree, (n) => n.type === 'button' && n.props['aria-label'] === 'edit.button');
  assert.equal(editBtns.length, 1, 'image-only message must show the edit button');

  // Enter edit mode.
  editBtns[0].props.onClick();
  tree = render(View, props);
  const editorCall = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];
  assert.ok(editorCall, 'editor must mount');
  assert.equal(editorCall.props.keptImages.length, 3);
  assert.equal(editorCall.props.canSave, true, 'canSave is true with images even when text is empty');

  // Remove only the first duplicate IMG_A via ×.
  const firstKey = editorCall.props.keptImages[0].key;
  editorCall.props.onRemoveImage(firstKey);
  tree = render(View, props);
  const afterRemove = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];
  assert.equal(afterRemove.props.keptImages.length, 2);
  assert.deepEqual(afterRemove.props.keptImages.map((x) => x.attachment), [IMG_A, IMG_B]);

  // Save & resend with text added and 2 remaining images.
  afterRemove.props.onChange('看看这两张图');
  tree = render(View, props);
  const beforeSave = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];
  await beforeSave.props.onSave();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].sessionId, 'sess-ui');
  assert.equal(calls[0].payload.newText, '看看这两张图');
  assert.deepEqual(calls[0].payload.keptImages, [IMG_A, IMG_B]);
});
