import assert from 'node:assert/strict';
import test from 'node:test';
import { SideClientController, uint8ArrayToBase64 } from '../src/client/api-client.js';
import {
  createEditableUserMessageNodeView,
  extractEditableAttachments,
  extractEditableImages,
  extractFilesFromDataTransfer,
  inferEditableImageMediaType,
} from '../src/client/editable-user-node.js';
import { readSessionFileAttachment } from '../src/host/rewind.js';
import { createHttpApiHandler } from '../src/host/http-api.js';
import { SideStore } from '../src/host/side-store.js';
import {
  combineEditableNotesAndDraft,
  extractEditableNotesBlock,
  formatAttachedAnnotationsForSend,
  matchAttachedAnnotationsBlock,
} from '../src/shared/review-formatter.js';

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

test('extractEditableAttachments preserves both images and files, and transfer/MIME helpers handle paste & drop', () => {
  const FILE_A = { attachmentId: 'file-1', name: 'spec.pdf', bytes: 2048 };
  const items = extractEditableAttachments([
    { type: 'image', attachment: IMG_A },
    { type: 'file', attachment: FILE_A },
    { type: 'text', text: 'check both' },
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[0].kind, 'image');
  assert.equal(items[0].source, 'existing');
  assert.equal(items[1].kind, 'file');
  assert.equal(items[1].source, 'existing');
  assert.deepEqual(items[1].attachment, FILE_A);

  assert.equal(inferEditableImageMediaType({ type: 'image/png', name: 'x' }), 'image/png');
  assert.equal(inferEditableImageMediaType({ type: '', name: 'photo.JPG' }), 'image/jpeg');
  assert.equal(inferEditableImageMediaType({ type: 'application/pdf', name: 'doc.pdf' }), '');

  const pastedPng = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
  const transfer = {
    items: [
      { kind: 'string', getAsFile: () => null },
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: true }), getAsFile: () => new Blob([]) },
      { kind: 'file', webkitGetAsEntry: () => ({ isDirectory: false }), getAsFile: () => pastedPng },
    ],
  };
  const extracted = extractFilesFromDataTransfer(transfer);
  assert.equal(extracted.files.length, 1);
  assert.equal(extracted.files[0], pastedPng);
  assert.equal(extracted.skippedDirectories, 1);
});

test('rewindAndResend uploads newly inserted images + files AND re-stages existing files BEFORE rewinding', async () => {
  const events = [];
  const prompts = [];
  const existingFile = { attachmentId: 'file-existing-1', name: 'notes.txt', bytes: 5 };
  const newImageBlob = Object.assign(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), { name: 'pasted.png' });
  const newPdfBlob = Object.assign(new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: 'application/pdf' }), { name: 'report.pdf' });

  const session = {
    sessionId: 'sess-mix',
    getSnapshot: () => ({ subagent: null }),
    async readAttachment(att) {
      events.push(`readImg:${att.attachmentId}`);
      return { ok: true, value: { attachment: att, data: new Uint8Array([1, 2, 3]) } };
    },
    async prompt(content, mode) {
      events.push('prompt');
      prompts.push({ content, mode });
      return { ok: true, value: { accepted: true } };
    },
  };
  let receiptSeq = 0;
  const fileUpload = {
    async uploadImage(sid, blob, mediaType, name) {
      receiptSeq += 1;
      events.push(`uploadImg:${name}:${mediaType}`);
      return { ok: true, value: { receiptId: `rcpt-img-${receiptSeq}` } };
    },
    async upload(sid, blob, name) {
      receiptSeq += 1;
      events.push(`uploadFile:${name}`);
      return { ok: true, value: { receiptId: `rcpt-file-${receiptSeq}` } };
    },
  };
  const ctx = {
    get: (key) => (key === 'fileUpload' ? fileUpload : undefined),
    sessions: { binding: (id) => (id === 'sess-mix' ? { session } : undefined) },
  };
  const controller = new SideClientController(ctx);
  controller._fetchSessionFileBlob = async (sid, att) => {
    events.push(`fetchFile:${sid}:${att.attachmentId}`);
    return new Blob([new Uint8Array([104, 101, 108, 108, 111])], { type: 'application/octet-stream' });
  };
  controller._post = async (body) => {
    events.push(`post:${body.action}`);
    return { hiddenTurns: [3] };
  };

  await controller.rewindAndResend('sess-mix', {
    targetTurn: 3,
    newText: '补图补文件重发',
    attachments: [
      { kind: 'image', source: 'existing', attachment: IMG_A },
      { kind: 'file', source: 'existing', attachment: existingFile },
      { kind: 'image', source: 'new', file: newImageBlob, mediaType: 'image/png' },
      { kind: 'file', source: 'new', file: newPdfBlob },
    ],
  });

  assert.deepEqual(events, [
    'readImg:att-aaa',
    'uploadImg:shot-1.png:image/png',
    'fetchFile:sess-mix:file-existing-1',
    'uploadFile:notes.txt',
    'uploadImg:pasted.png:image/png',
    'uploadFile:report.pdf',
    'post:session.rewind',
    'prompt',
  ]);
  assert.deepEqual(prompts, [{
    mode: 'queue',
    content: [
      { type: 'file', receiptId: 'rcpt-img-1' },
      { type: 'file', receiptId: 'rcpt-file-2' },
      { type: 'file', receiptId: 'rcpt-img-3' },
      { type: 'file', receiptId: 'rcpt-file-4' },
      { type: 'text', text: '补图补文件重发' },
    ],
  }]);
});

test('EditableUserMessageNodeView lets user insert new images & files when editing a plain text message', async () => {
  function createReactHarness() {
    const states = [];
    const refs = [];
    let cursor = 0;
    let refCursor = 0;
    const React = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      memo: (fn) => fn,
      useId: () => 'test-plain-id',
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

  // Exact user repro: plain text message, stopped (running: false), enter edit mode, insert image + file.
  const props = {
    sessionId: 'sess-plain',
    node: {
      location: { turn: 1 },
      data: {
        seq: 1,
        content: [{ type: 'text', text: '原来只有纯文本' }],
      },
    },
    renderFactorySlot: () => null,
    loadImage: Object.assign(async () => 'blob:mock', { peek: () => null }),
    useSession: (sel) => sel({ running: false, removed: false, subagent: null }),
    useChat: (sel) => sel({ timeline: { turnOrder: [1] } }),
  };

  let tree = render(View, props);
  const editBtn = findAll(tree, (n) => n.type === 'button' && n.props['aria-label'] === 'edit.button')[0];
  assert.ok(editBtn);
  editBtn.props.onClick();

  tree = render(View, props);
  const editor = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];
  assert.ok(editor);
  assert.equal(editor.props.attachments.length, 0);

  const newImg = Object.assign(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }), { name: 'screenshot.png' });
  const newDoc = Object.assign(new Blob([new Uint8Array([4, 5, 6])], { type: 'application/pdf' }), { name: 'design.pdf' });
  editor.props.onAddFiles([newImg, newDoc]);

  tree = render(View, props);
  const updated = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];
  assert.equal(updated.props.attachments.length, 2);
  assert.equal(updated.props.attachments[0].kind, 'image');
  assert.equal(updated.props.attachments[0].source, 'new');
  assert.equal(updated.props.attachments[1].kind, 'file');
  assert.equal(updated.props.attachments[1].source, 'new');

  await updated.props.onSave();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.newText, '原来只有纯文本');
  assert.equal(calls[0].payload.attachments.length, 2);
  assert.equal(calls[0].payload.attachments[0].file, newImg);
  assert.equal(calls[0].payload.attachments[1].file, newDoc);
});

test('Host readSessionFileAttachment & HTTP GET attachment.readFile enforce session ownership', async () => {
  const FILE_REF = { attachmentId: 'att-file-42', name: 'spec.pdf', bytes: 4 };
  const fakeSession = {
    snapshotEvents: () => [
      { type: 'user/message', seq: 1, data: { content: [{ type: 'file', attachment: FILE_REF }] } },
    ],
  };
  const fakeCtx = {
    get: (key) => {
      if (key === 'sessions') return { get: (id) => (id === 's1' ? fakeSession : undefined) };
      if (key === 'attachments') {
        return {
          async *readFileStream(ref) {
            assert.equal(ref.attachmentId, 'att-file-42');
            yield new Uint8Array([0x25, 0x50]);
            yield new Uint8Array([0x44, 0x46]);
          },
        };
      }
      return undefined;
    },
  };

  const out = await readSessionFileAttachment(fakeCtx, { sessionId: 's1', attachmentId: 'att-file-42' });
  assert.equal(out.attachment.name, 'spec.pdf');
  assert.deepEqual([...out.data], [0x25, 0x50, 0x44, 0x46]);

  await assert.rejects(
    () => readSessionFileAttachment(fakeCtx, { sessionId: 's1', attachmentId: 'att-other' }),
    /not found in session/,
  );

  const store = new SideStore({ storagePath: '/tmp/dsh-side-test-file-read-unused.json' });
  const handler = createHttpApiHandler(store, {
    readSessionFile: (payload) => readSessionFileAttachment(fakeCtx, payload),
  });
  const res = await handler(new Request('http://localhost/api/dsh-side?action=attachment.readFile&sessionId=s1&attachmentId=att-file-42'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('x-dsh-side-file-name'), encodeURIComponent('spec.pdf'));
  const bytes = new Uint8Array(await res.arrayBuffer());
  assert.deepEqual([...bytes], [0x25, 0x50, 0x44, 0x46]);
});

test('EditableUserMessageNodeView displays and edits attached annotation capsule for both text+notes and notes-only messages', async () => {
  const formattedWithText = formatAttachedAnnotationsForSend([
    { selectedText: '第一段原文', comment: '帮我改这里', tag: 'comment', anchor: { label: '助手回复' } },
    { selectedText: '第二段原文', comment: '再解释一下', tag: 'question', anchor: { label: '助手回复' } },
  ], '顺便一起看一下', { locale: 'zh' });

  const extracted = extractEditableNotesBlock(formattedWithText);
  assert.equal(extracted.notes.items.length, 2);
  assert.equal(extracted.bodyText, '顺便一起看一下');

  // Notes-only message must also extract cleanly with empty bodyText instead of dumping raw HTML comments.
  const formattedOnly = formatAttachedAnnotationsForSend([
    { selectedText: '单条引用', comment: '只发注释', tag: 'comment', anchor: { label: '助手回复' } },
  ], '', { locale: 'zh' });
  const extractedOnly = extractEditableNotesBlock(formattedOnly);
  assert.equal(extractedOnly.notes.items.length, 1);
  assert.equal(extractedOnly.bodyText, '');
  const combinedWithNewText = combineEditableNotesAndDraft(extractedOnly.notes, '追加一句说明');
  const reparsed = matchAttachedAnnotationsBlock(combinedWithNewText, 0);
  assert.equal(reparsed.data.count, 1);
  assert.equal(reparsed.data.hasTrailingText, true);
  assert.equal(combinedWithNewText.slice(reparsed.end), '追加一句说明');

  // Drive EditableUserMessageNodeView to verify capsule props, single-note deletion, comment edit, and resend.
  function createReactHarness() {
    const states = [];
    const refs = [];
    let cursor = 0;
    let refCursor = 0;
    const React = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      Fragment: Symbol('Fragment'),
      memo: (fn) => fn,
      useId: () => 'test-notes-id',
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
  const props = {
    sessionId: 'sess-notes-edit',
    node: {
      location: { turn: 1 },
      data: { seq: 4, content: [{ type: 'text', text: formattedWithText }] },
    },
    renderFactorySlot: () => null,
    loadImage: Object.assign(async () => 'blob:mock', { peek: () => null }),
    useSession: (sel) => sel({ running: false, removed: false, subagent: null }),
    useChat: (sel) => sel({ timeline: { turnOrder: [1] } }),
  };

  let tree = render(View, props);
  const editBtn = findAll(tree, (n) => n.type === 'button' && n.props['aria-label'] === 'edit.button')[0];
  editBtn.props.onClick();

  tree = render(View, props);
  let editor = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];
  assert.equal(editor.props.draft, '顺便一起看一下');
  assert.equal(editor.props.editNotes.items.length, 2);

  // Delete first note and update second note comment.
  editor.props.onRemoveNote(editor.props.editNotes.items[0].key);
  tree = render(View, props);
  editor = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];
  assert.equal(editor.props.editNotes.items.length, 1);
  editor.props.onUpdateNoteComment(editor.props.editNotes.items[0].key, '改成新评论');
  tree = render(View, props);
  editor = findAll(tree, (n) => typeof n.type === 'function' && n.type.name === 'SkillEditorTextarea')[0];

  await editor.props.onSave();
  assert.equal(calls.length, 1);
  const sentMatch = matchAttachedAnnotationsBlock(calls[0].payload.newText, 0);
  assert.equal(sentMatch.data.count, 1);
  assert.equal(sentMatch.data.items[0].comment, '改成新评论');
  assert.equal(calls[0].payload.newText.slice(sentMatch.end), '顺便一起看一下');
});
