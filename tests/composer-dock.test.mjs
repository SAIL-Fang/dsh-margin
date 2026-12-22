import assert from 'node:assert/strict';
import test from 'node:test';
import { SideClientController } from '../src/client/api-client.js';
import {
  composerHasDraftOrAttachments,
  composerHasNativeContent,
  composerHasOpenMenu,
  createComposerNotesDock,
} from '../src/client/composer-dock.js';

function createFakeElement({
  textContent = '',
  attrs = {},
  selectors = {},
  closestMap = {},
} = {}) {
  const el = {
    textContent,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
    hasAttribute: (name) => name in attrs,
    closest: (sel) => (sel in closestMap ? closestMap[sel] : null),
    querySelector: (sel) => (sel in selectors ? selectors[sel] : null),
    querySelectorAll: (sel) => {
      const hit = selectors[sel];
      if (!hit) return [];
      return Array.isArray(hit) ? hit : [hit];
    },
  };
  return el;
}

test('composerHasDraftOrAttachments detects draft text, draft attachmentIds/count, decorators, and card img fallback', () => {
  const emptyEditable = createFakeElement({ textContent: '\u200B  ' });
  const emptyCard = createFakeElement();
  const emptySeat = createFakeElement({ selectors: { '[data-composer-card]': emptyCard } });

  assert.equal(composerHasDraftOrAttachments({
    seat: emptySeat,
    editable: emptyEditable,
    inputState: { draft: '', attachmentIds: [], phase: 'plain' },
  }), false);

  // Pasted image / regular file tracked via DSH InputState.attachmentIds (empty text box).
  assert.equal(composerHasDraftOrAttachments({
    seat: emptySeat,
    editable: emptyEditable,
    inputState: { draft: '', attachmentIds: ['att-img-1'], phase: 'plain' },
  }), true);

  // Count form used by ComposerNotesDock selector.
  assert.equal(composerHasDraftOrAttachments({
    seat: emptySeat,
    editable: emptyEditable,
    inputState: { draft: '', attachmentCount: 2, phase: 'plain' },
  }), true);

  // Non-empty draft text in InputState.
  assert.equal(composerHasDraftOrAttachments({
    seat: emptySeat,
    editable: emptyEditable,
    inputState: { draft: 'hi', attachmentIds: [], phase: 'plain' },
  }), true);

  // Lexical decorator (e.g. quote/skill chip) inside contenteditable.
  const decoratorEditable = createFakeElement({
    textContent: '',
    selectors: { '[data-lexical-decorator="true"]': {} },
  });
  assert.equal(composerHasDraftOrAttachments({
    seat: emptySeat,
    editable: decoratorEditable,
    inputState: { draft: '', attachmentIds: [], phase: 'plain' },
  }), true);

  // DOM fallback when useInput/input prop is unavailable: native <img> inside [data-composer-card].
  const nativeImg = createFakeElement({ closestMap: { '[data-dsh-side-ui]': null } });
  const cardWithImg = createFakeElement({ selectors: { img: [nativeImg] } });
  const seatWithImg = createFakeElement({ selectors: { '[data-composer-card]': cardWithImg } });
  assert.equal(composerHasDraftOrAttachments({
    seat: seatWithImg,
    editable: emptyEditable,
    inputState: null,
  }), true);

  // Plugin's own <img> inside [data-dsh-side-ui] must never trigger false positives.
  const pluginImg = createFakeElement({ closestMap: { '[data-dsh-side-ui]': {} } });
  const cardWithPluginImg = createFakeElement({ selectors: { img: [pluginImg] } });
  const seatWithPluginImg = createFakeElement({ selectors: { '[data-composer-card]': cardWithPluginImg } });
  assert.equal(composerHasDraftOrAttachments({
    seat: seatWithPluginImg,
    editable: emptyEditable,
    inputState: null,
  }), false);
});

test('composerHasOpenMenu and composerHasNativeContent protect command popups and non-plain phases', () => {
  const emptyEditable = createFakeElement({ textContent: '' });

  // Open listbox overlay inside [data-composer-card].
  const overlay = createFakeElement({
    selectors: { '[role="listbox"], [role="option"], [role="menu"]': {} },
  });
  const cardWithMenu = createFakeElement({ selectors: { '[data-composer-overlay]': overlay } });
  const seatWithMenu = createFakeElement({ selectors: { '[data-composer-card]': cardWithMenu } });
  assert.equal(composerHasOpenMenu({ seat: seatWithMenu, editable: emptyEditable }), true);
  assert.equal(composerHasDraftOrAttachments({ seat: seatWithMenu, editable: emptyEditable }), false);
  assert.equal(composerHasNativeContent({
    seat: seatWithMenu,
    editable: emptyEditable,
    inputState: { draft: '', attachmentIds: [], phase: 'plain' },
  }), true);

  // Open '+' command button via aria-expanded="true".
  const openBtn = createFakeElement({ closestMap: { '[data-dsh-side-ui]': null } });
  const seatWithExpandedBtn = createFakeElement({
    selectors: { 'button[aria-haspopup="listbox"][aria-expanded="true"]': openBtn },
  });
  assert.equal(composerHasOpenMenu({ seat: seatWithExpandedBtn, editable: emptyEditable }), true);

  // Non-plain phases (claimed slash command, sending, submitting, adjudicating).
  for (const phase of ['claimed', 'adjudicating', 'submitting', 'sending']) {
    assert.equal(composerHasNativeContent({
      editable: emptyEditable,
      inputState: { draft: '', attachmentIds: [], phase },
    }), true);
  }
});

test('ComposerNotesDock lets Enter pass through to DSH when image is pasted so image + annotation send together', async () => {
  const prevDocument = globalThis.document;
  const prevWindow = globalThis.window;
  const prevElement = globalThis.Element;

  class FakeElement {
    constructor(opts = {}) {
      this.textContent = opts.textContent || '';
      this._attrs = opts.attrs || {};
      this._closest = opts.closest || {};
      this._selectors = opts.selectors || {};
    }
    getAttribute(name) { return name in this._attrs ? this._attrs[name] : null; }
    closest(sel) { return sel in this._closest ? this._closest[sel] : null; }
    querySelector(sel) { return sel in this._selectors ? this._selectors[sel] : null; }
    querySelectorAll(sel) {
      const hit = this._selectors[sel];
      if (!hit) return [];
      return Array.isArray(hit) ? hit : [hit];
    }
  }

  const keydownListeners = [];
  globalThis.Element = FakeElement;
  globalThis.window = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
  };
  globalThis.document = {
    body: {},
    addEventListener(type, fn, capture) {
      if (type === 'keydown' && capture) keydownListeners.push(fn);
    },
    removeEventListener(type, fn) {
      const idx = keydownListeners.indexOf(fn);
      if (idx >= 0) keydownListeners.splice(idx, 1);
    },
  };

  try {
    const states = [];
    const refs = [];
    const cleanups = [];
    let stateCursor = 0;
    let refCursor = 0;
    let effectCursor = 0;
    const prevDeps = [];

    const React = {
      createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
      useState(init) {
        const i = stateCursor++;
        if (!(i in states)) states[i] = typeof init === 'function' ? init() : init;
        return [states[i], (next) => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
      },
      useRef(init) {
        const i = refCursor++;
        if (!(i in refs)) refs[i] = { current: init };
        return refs[i];
      },
      useCallback: (fn) => fn,
      useEffect(fn, deps) {
        const i = effectCursor++;
        const old = prevDeps[i];
        const changed = !old || !deps || old.length !== deps.length || deps.some((d, idx) => !Object.is(d, old[idx]));
        if (changed) {
          if (typeof cleanups[i] === 'function') cleanups[i]();
          prevDeps[i] = deps;
          cleanups[i] = fn() || null;
        }
      },
    };

    const sentPayloads = [];
    const convService = {
      async sendSession(session, text, attachmentIds, mode, _signal, accept) {
        sentPayloads.push({ sid: session.sessionId, text, attachmentIds: [...attachmentIds], mode });
        accept?.();
        return { kind: 'success' };
      },
    };
    const fakeCtx = {
      get: (k) => (k === 'conversation' ? convService : undefined),
      sessions: { binding: () => ({ session: { sessionId: 'sess-img-note' } }) },
      sidebarRight: { mounted: { getSnapshot: () => 'sess-img-note' } },
    };
    const controller = new SideClientController(fakeCtx);
    controller.setConversation(convService);
    const restoreSend = controller.installSendInterceptor(convService);
    controller._post = async (body) => {
      if (body.action === 'annotation.update') {
        const cur = controller.getBundle('sess-img-note');
        const found = cur.annotations.find((a) => a.id === body.id);
        return found ? { ...found, status: body.status || found.status } : { id: body.id, status: body.status };
      }
      return { ok: true };
    };
    controller._setBundle('sess-img-note', {
      sessionId: 'sess-img-note',
      annotations: [{
        id: 'note-1',
        sessionId: 'sess-img-note',
        status: 'open',
        selectedText: '需要调整的文案',
        comment: '按这张截图改',
        tag: 'comment',
        anchor: {},
      }],
      parentAnnotations: [],
      sideChats: [],
      forkInfo: null,
      hiddenTurns: [],
    });

    const ComposerNotesDock = createComposerNotesDock(React, null, {
      ctx: fakeCtx,
      controller,
      highlights: { locateAndPulse: () => {} },
      translate: (k) => k,
    });

    let currentInput = { draft: '', attachmentIds: ['pasted-img-1'], phase: 'plain' };
    let nativeSubmitCalls = 0;
    const inputActions = {
      submit() {
        nativeSubmitCalls += 1;
        void convService.sendSession(
          { sessionId: 'sess-img-note' },
          currentInput.draft,
          currentInput.attachmentIds,
          'queue',
        );
      },
    };

    const renderDock = () => {
      stateCursor = 0;
      refCursor = 0;
      effectCursor = 0;
      return ComposerNotesDock({
        sessionId: 'sess-img-note',
        useInput: (sel) => sel(currentInput),
        inputActions,
      });
    };

    // Build composer DOM seat & empty contenteditable box.
    const seatEl = new FakeElement();
    const editableEl = new FakeElement({
      textContent: '',
      closest: {
        '[contenteditable="true"]': null,
        '[data-composer-seat]': seatEl,
        '[data-dsh-side-session-id]': null,
        '[data-composer-card]': null,
      },
    });
    editableEl._closest['[contenteditable="true"]'] = editableEl;

    // 1. Render with a pasted image + open annotation.
    renderDock();
    assert.equal(keydownListeners.length, 1);

    let prevented = false;
    let stopped = false;
    keydownListeners[0]({
      key: 'Enter',
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      target: editableEl,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
    });

    // Must NOT hijack Enter when an image is pasted!
    assert.equal(prevented, false, 'Enter must NOT be prevented when composer has pasted image attachment');
    assert.equal(stopped, false, 'Enter must NOT stop propagation when composer has pasted image attachment');
    assert.equal(sentPayloads.length, 0, 'sendPendingAnnotationsNow must NOT bypass native submit');

    // Now simulate DSH native Enter submitting the pasted image through wrapped sendSession:
    await convService.sendSession({ sessionId: 'sess-img-note' }, '', ['pasted-img-1'], 'queue');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(sentPayloads.length, 1);
    assert.deepEqual(sentPayloads[0].attachmentIds, ['pasted-img-1'], 'pasted image must be preserved in attachmentIds');
    assert.match(sentPayloads[0].text, /<!-- dsh-side-notes:start -->/, 'annotation block must be attached');
    assert.match(sentPayloads[0].text, /按这张截图改/, 'annotation comment must be included');
    assert.equal(controller.getPendingComposerAnnotations('sess-img-note').length, 0, 'annotation should resolve after send');

    // 2. Re-add a pending annotation, still with pasted image, open card, and click "Send now" -> routes via inputActions.submit()!
    controller._setBundle('sess-img-note', {
      sessionId: 'sess-img-note',
      annotations: [{
        id: 'note-2',
        sessionId: 'sess-img-note',
        status: 'open',
        selectedText: '第二段',
        comment: '再看这张图',
        tag: 'comment',
        anchor: {},
      }],
      parentAnnotations: [],
      sideChats: [],
      forkInfo: null,
      hiddenTurns: [],
    });
    currentInput = { draft: '', attachmentIds: ['pasted-img-2'], phase: 'plain' };
    // Open card by clicking chip then setting anchorRect state.
    let tree = renderDock();
    const findNode = (node, pred) => {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const r = findNode(item, pred);
          if (r) return r;
        }
        return null;
      }
      if (pred(node)) return node;
      return node.children ? findNode(node.children, pred) : null;
    };
    const chip = findNode(tree, (n) => n.props?.className === 'dsh-side-dock-chip');
    assert.ok(chip);
    // Simulate anchor measurement & open.
    refs[1].current = { getBoundingClientRect: () => ({ left: 40, top: 600, right: 180, bottom: 632, width: 140 }) };
    chip.props.onClick();
    tree = renderDock();
    const sendNowBtn = findNode(tree, (n) => n.type === 'button' && n.children?.includes('dock.sendNow'));
    assert.ok(sendNowBtn, 'dock.sendNow button should be rendered in open preview card');
    await sendNowBtn.props.onClick();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(nativeSubmitCalls, 1, 'dock.sendNow must route through inputActions.submit() when composer has pasted image');
    assert.equal(sentPayloads.length, 2);
    assert.deepEqual(sentPayloads[1].attachmentIds, ['pasted-img-2']);
    assert.match(sentPayloads[1].text, /再看这张图/);

    // 3. Re-add a pending annotation with EMPTY composer (no draft, no attachments) -> Enter IS intercepted and sends annotations alone!
    controller._setBundle('sess-img-note', {
      sessionId: 'sess-img-note',
      annotations: [{
        id: 'note-3',
        sessionId: 'sess-img-note',
        status: 'open',
        selectedText: '纯注释文本',
        comment: '直接按回车发送',
        tag: 'comment',
        anchor: {},
      }],
      parentAnnotations: [],
      sideChats: [],
      forkInfo: null,
      hiddenTurns: [],
    });
    currentInput = { draft: '', attachmentIds: [], phase: 'plain' };
    renderDock();

    prevented = false;
    stopped = false;
    keydownListeners[0]({
      key: 'Enter',
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      isComposing: false,
      target: editableEl,
      preventDefault: () => { prevented = true; },
      stopPropagation: () => { stopped = true; },
    });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(prevented, true, 'Enter must still be intercepted when composer is genuinely empty');
    assert.equal(stopped, true);
    assert.equal(sentPayloads.length, 3);
    assert.deepEqual(sentPayloads[2].attachmentIds, []);
    assert.match(sentPayloads[2].text, /直接按回车发送/);

    for (const c of cleanups) { if (typeof c === 'function') c(); }
    restoreSend();
    controller.dispose();
  } finally {
    globalThis.document = prevDocument;
    globalThis.window = prevWindow;
    globalThis.Element = prevElement;
  }
});
