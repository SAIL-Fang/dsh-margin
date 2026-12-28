#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

function findChromeExecutable() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

const chromePath = findChromeExecutable();
if (!chromePath) {
  console.warn('smoke:browser skipped — Chrome/Chromium executable not found (set CHROME_PATH to enable).');
  process.exit(0);
}

const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-margin-smoke-'));
const clientUrl = `file://${path.join(ROOT_DIR, 'client.js')}`;
const htmlPath = path.join(tmpDir, 'smoke.html');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: 1280px; height: 800px; overflow: hidden; background: #151517; color: #f3f4f6; font-family: -apple-system, BlinkMacSystemFont, sans-serif; }
  #app { position: relative; width: 1280px; height: 800px; display: flex; flex-direction: column; }
  #chat-scroll { flex: 1; overflow-y: auto; padding: 480px 40px 24px; }
  #composer-seat { height: 112px; padding: 8px 40px 14px; background: #1b1b1e; border-top: 1px solid rgba(255,255,255,0.08); }
  #composer-box { height: 54px; border-radius: 14px; background: #232326; border: 1px solid rgba(255,255,255,0.12); padding: 8px 12px; }
  #editor-host { width: 640px; }
</style>
</head>
<body data-ds-dark-theme="">
<div id="app">
  <main id="main-pane" style="display:flex;flex-direction:column;height:100%;">
    <div id="chat-scroll" data-conversation-scroll="">
      <div id="editor-host"></div>
      <div id="notes-only-host" style="margin-top:20px;"></div>
    </div>
    <div id="composer-seat" data-composer-seat="">
      <div id="suggestions-host"></div>
      <div id="notes-dock-host"></div>
      <div data-composer-card="true">
        <div id="composer-box" contenteditable="true"></div>
      </div>
    </div>
  </main>
</div>
<pre id="smoke-result"></pre>

<script>
// Minimal synchronous React-compatible real-DOM runtime for headless Chromium smoke checks.
(function initMiniReact() {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const Fragment = Symbol('Fragment');
  const Portal = Symbol('Portal');
  const instances = new Map();
  let currentInst = null;
  let hookIdx = 0;
  let pendingEffects = [];
  let pendingLayoutEffects = [];
  let idSeq = 0;

  class Component {
    constructor(props) { this.props = props; this.state = {}; }
    setState(patch) {
      const next = typeof patch === 'function' ? patch(this.state, this.props) : patch;
      this.state = { ...this.state, ...next };
      rerenderAll();
    }
  }

  function createElement(type, props, ...children) {
    return { type, props: props || {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false && c !== true) };
  }

  function createPortal(vnode, container) {
    return { type: Portal, props: { container }, children: [vnode] };
  }

  function getInst(key) {
    let inst = instances.get(key);
    if (!inst) {
      inst = { states: [], refs: [], memos: [], effects: [], ids: [], classInst: null };
      instances.set(key, inst);
    }
    return inst;
  }

  const React = {
    Fragment,
    Component,
    createElement,
    memo: (fn) => fn,
    useId() {
      const i = hookIdx++;
      if (!currentInst.ids[i]) currentInst.ids[i] = 'r' + (++idSeq);
      return currentInst.ids[i];
    },
    useState(init) {
      const inst = currentInst;
      const i = hookIdx++;
      if (!(i in inst.states)) inst.states[i] = typeof init === 'function' ? init() : init;
      const set = (next) => {
        const val = typeof next === 'function' ? next(inst.states[i]) : next;
        if (val !== inst.states[i]) {
          inst.states[i] = val;
          scheduleRerender();
        }
      };
      return [inst.states[i], set];
    },
    useRef(init) {
      const i = hookIdx++;
      if (!(i in currentInst.refs)) currentInst.refs[i] = { current: init };
      return currentInst.refs[i];
    },
    useMemo(fn, deps) {
      const i = hookIdx++;
      const prev = currentInst.memos[i];
      if (!prev || !deps || deps.length !== prev.deps?.length || deps.some((d, j) => d !== prev.deps[j])) {
        const val = fn();
        currentInst.memos[i] = { val, deps };
        return val;
      }
      return prev.val;
    },
    useCallback(fn, deps) { return React.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const inst = currentInst;
      const i = hookIdx++;
      const prev = inst.effects[i];
      const changed = !prev || !deps || !prev.deps || deps.some((d, j) => d !== prev.deps[j]);
      if (changed) {
        inst.effects[i] = { deps, cleanup: prev?.cleanup || null };
        pendingEffects.push(() => {
          try { prev?.cleanup?.(); } catch {}
          const cleanup = fn();
          inst.effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        });
      }
    },
    useLayoutEffect(fn, deps) {
      const inst = currentInst;
      const i = hookIdx++;
      const prev = inst.effects[i];
      const changed = !prev || !deps || !prev.deps || deps.some((d, j) => d !== prev.deps[j]);
      if (changed) {
        inst.effects[i] = { deps, cleanup: prev?.cleanup || null };
        pendingLayoutEffects.push(() => {
          try { prev?.cleanup?.(); } catch {}
          const cleanup = fn();
          inst.effects[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null };
        });
      }
    },
  };

  function toDom(vnode, pathKey, isSvg, portals) {
    if (vnode === null || vnode === undefined || typeof vnode === 'boolean') return document.createTextNode('');
    if (typeof vnode === 'string' || typeof vnode === 'number') return document.createTextNode(String(vnode));
    if (Array.isArray(vnode)) {
      const frag = document.createDocumentFragment();
      vnode.forEach((c, idx) => frag.appendChild(toDom(c, pathKey + '.' + idx, isSvg, portals)));
      return frag;
    }
    if (vnode.type === Fragment) {
      const frag = document.createDocumentFragment();
      vnode.children.forEach((c, idx) => frag.appendChild(toDom(c, pathKey + '.' + idx, isSvg, portals)));
      return frag;
    }
    if (vnode.type === Portal) {
      portals.push({ container: vnode.props.container, vnode: vnode.children[0], pathKey: pathKey + ':P' });
      return document.createTextNode('');
    }
    if (typeof vnode.type === 'function') {
      const inst = getInst(pathKey + ':' + (vnode.type.name || 'fn'));
      if (vnode.type.prototype && vnode.type.prototype.render) {
        const props = { ...vnode.props, children: vnode.children };
        if (!inst.classInst) {
          inst.classInst = new vnode.type(props);
        } else {
          inst.classInst.props = props;
          if (typeof vnode.type.getDerivedStateFromProps === 'function') {
            const patch = vnode.type.getDerivedStateFromProps(props, inst.classInst.state);
            if (patch) inst.classInst.state = { ...inst.classInst.state, ...patch };
          }
        }
        try {
          const out = inst.classInst.render();
          return toDom(out, pathKey + '/C', isSvg, portals);
        } catch (err) {
          if (typeof vnode.type.getDerivedStateFromError === 'function') {
            inst.classInst.state = { ...inst.classInst.state, ...vnode.type.getDerivedStateFromError(err) };
          }
          if (typeof inst.classInst.componentDidCatch === 'function') {
            inst.classInst.componentDidCatch(err);
          }
          const out = inst.classInst.render();
          return toDom(out, pathKey + '/F', isSvg, portals);
        }
      }
      const prevInst = currentInst;
      const prevIdx = hookIdx;
      currentInst = inst;
      hookIdx = 0;
      let rendered;
      try {
        rendered = vnode.type({ ...vnode.props, children: vnode.children });
      } finally {
        currentInst = prevInst;
        hookIdx = prevIdx;
      }
      return toDom(rendered, pathKey + '/F', isSvg, portals);
    }
    const nextSvg = isSvg || vnode.type === 'svg';
    const el = nextSvg ? document.createElementNS(SVG_NS, vnode.type) : document.createElement(vnode.type);
    for (const [k, v] of Object.entries(vnode.props || {})) {
      if (v === undefined || v === null || k === 'children' || k === 'key') continue;
      if (k === 'ref') {
        if (typeof v === 'function') v(el);
        else if (typeof v === 'object') v.current = el;
      } else if (k === 'className') {
        el.setAttribute('class', String(v));
      } else if (k === 'style' && typeof v === 'object') {
        Object.assign(el.style, v);
      } else if (k === 'value' && (vnode.type === 'textarea' || vnode.type === 'input')) {
        el.value = String(v);
      } else if (k === 'checked' && vnode.type === 'input') {
        el.checked = Boolean(v);
      } else if (k === 'disabled') {
        if (v) el.setAttribute('disabled', '');
      } else if (k.startsWith('on') && typeof v === 'function') {
        const rawEv = k.slice(2).toLowerCase();
        const evName = (rawEv === 'change' && (vnode.type === 'textarea' || vnode.type === 'input')) ? 'input' : rawEv;
        el.addEventListener(evName, (evt) => {
          if (rendering && evName === 'blur') return;
          Object.defineProperty(evt, 'currentTarget', { configurable: true, get: () => el });
          v(evt);
        });
      } else if (typeof v !== 'boolean') {
        el.setAttribute(k, String(v));
      } else if (v) {
        el.setAttribute(k, '');
      }
    }
    vnode.children.forEach((c, idx) => el.appendChild(toDom(c, pathKey + '.' + idx, nextSvg, portals)));
    return el;
  }

  const roots = [];
  const portalNodes = [];
  let rendering = false;
  let scheduled = false;
  function scheduleRerender() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      rerenderAll();
    });
  }
  function flushEffects() {
    while (pendingLayoutEffects.length > 0 || pendingEffects.length > 0) {
      const l = pendingLayoutEffects.splice(0);
      for (const fn of l) fn();
      const e = pendingEffects.splice(0);
      for (const fn of e) fn();
    }
  }
  function rerenderAll() {
    if (rendering) return;
    rendering = true;
    try {
      for (const n of portalNodes.splice(0)) n.remove();
      const portals = [];
      for (const r of roots) {
        r.container.innerHTML = '';
        r.container.appendChild(toDom(r.renderFn(), r.key, false, portals));
      }
      for (const p of portals) {
        const wrap = document.createElement('div');
        wrap.setAttribute('data-smoke-portal', '1');
        wrap.appendChild(toDom(p.vnode, p.pathKey, false, []));
        p.container.appendChild(wrap);
        portalNodes.push(wrap);
      }
    } finally {
      rendering = false;
    }
    flushEffects();
  }

  window.__SmokeReact = React;
  window.__SmokeReactDOM = { createPortal };
  window.__SmokeMount = function mount(key, container, renderFn) {
    const idx = roots.findIndex((r) => r.key === key);
    if (idx >= 0) roots[idx] = { key, container, renderFn };
    else roots.push({ key, container, renderFn });
    rerenderAll();
  };
  window.__SmokeRerender = rerenderAll;
})();

const smokeErrors = [];
const origConsoleError = console.error.bind(console);
console.error = (...args) => { smokeErrors.push(args.map(String).join(' ')); origConsoleError(...args); };
window.addEventListener('error', (e) => smokeErrors.push(String(e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => smokeErrors.push(String(e.reason)));

let loadedEntry = null;
window.__ModuleLoader__ = {
  load(entry) { loadedEntry = entry; },
};
</script>
<script src="${clientUrl}"></script>
<script>
(async function runSmoke() {
  const checks = [];
  function assertCheck(name, cond, detail) {
    checks.push({ name, ok: Boolean(cond), detail: detail || '' });
  }

  try {
    assertCheck('client.js loaded via __ModuleLoader__', Boolean(loadedEntry && typeof loadedEntry.factory === 'function'));

    // Stub fetch for /api/dsh-side bundles so Suggestions & Edit run cleanly offline.
    const origFetch = window.fetch;
    let smokeAnnotations = [];
    let smokeSideAnnotations = [];
    let smokeSideChats = [];
    window.fetch = async (url, init) => {
      const s = String(url);
      if (s.includes('/api/dsh-side')) {
        let body = null;
        try { body = init?.body ? JSON.parse(String(init.body)) : null; } catch {}
        if (body && body.action === 'annotation.update') {
          let updated = null;
          const patchList = (list) => list.map((a) => {
            if (a.id !== body.id) return a;
            updated = {
              ...a,
              ...(body.status !== undefined ? { status: body.status } : {}),
              ...(body.comment !== undefined ? { comment: body.comment } : {}),
            };
            return updated;
          });
          smokeAnnotations = patchList(smokeAnnotations);
          smokeSideAnnotations = patchList(smokeSideAnnotations);
          return new Response(JSON.stringify({ ok: true, data: updated || { id: body.id, status: body.status, comment: body.comment } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const isSideReq = s.includes('sessionId=sess-side-1');
        return new Response(JSON.stringify({
          ok: true,
          data: {
            sessionId: isSideReq ? 'sess-side-1' : 'sess-smoke',
            annotations: isSideReq ? smokeSideAnnotations : smokeAnnotations,
            parentAnnotations: [],
            sideChats: isSideReq ? [] : smokeSideChats,
            forkInfo: null,
            hiddenTurns: [],
            allSideChatIds: smokeSideChats.map((sc) => sc.sideSessionId),
            promptSuggestions: {
              options: ['改回 still_true，并补上任务提示', '只把那条改回 still_true', '先不改'],
              sourceKey: 'smoke-sug-1',
              updatedAt: Date.now(),
            },
            settings: { promptSuggestionsEnabled: true },
          },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return origFetch(url, init);
    };

    const plugin = loadedEntry.factory((id) => {
      if (id === 'react') return window.__SmokeReact;
      if (id === 'react-dom') return window.__SmokeReactDOM;
      throw new Error('Unexpected require: ' + id);
    });

    const slotsByName = new Map();
    // Mirror DSH SlotCore's single-declarer invariant: built-in slots already declared by DSH
    // (such as conversation.chat.user.before / user-actions) MUST throw if re-declared in children.
    const alreadyDeclaredSlots = new Set([
      'conversation.chat.user.before',
      'conversation.chat.user-actions',
      'conversation.chat.selection-actions',
    ]);
    const skillList = [
      { name: 'agent-session-resume', description: 'Resume previous session' },
      { name: 'code-review', description: 'Review branch diff', modelInvocable: false },
      { name: 'diagnosing-bugs', description: 'Diagnose hard bugs' },
      { name: 'dsh-doc', description: 'DSH documentation' },
      { name: 'frontend-design', description: 'Frontend UI design' },
    ];
    const fakeCtx = {
      locale: {
        register: () => () => {},
        bind: () => (k) => k,
        getLocale: () => ({ active: 'zh' }),
        subscribe: () => () => {},
      },
      effect: (fn) => { fn(); },
      inject: (deps, fn) => {
        if (Array.isArray(deps) && deps.every((d) => fakeCtx[d] !== undefined)) fn(fakeCtx);
      },
      uiConversation: { userText: { register: () => () => {} } },
      resources: { register: () => () => {} },
      sidebarRightTabs: { register: () => () => {} },
      conversation: (() => {
        const calls = [];
        return {
          __calls: calls,
          sendSession: async (session, text, attachmentIds, mode, _signal, accept) => {
            calls.push({ sid: session?.sessionId, text, attachmentIds: Array.isArray(attachmentIds) ? [...attachmentIds] : [], mode });
            accept?.();
            return { kind: 'success' };
          },
        };
      })(),
      get: (key) => {
        if (key === 'remote:skills' || key === 'remote.skills') return { list: async () => ({ ok: true, value: { skills: skillList } }) };
        if (key === 'remote:sessionReferenceResolver' || key === 'remote.sessionReferenceResolver') {
          return {
            candidates: async (_sid, q) => {
              const all = [
                {
                  sessionId: 'sess-ref-1',
                  label: 'CA豁免继承方案',
                  displayTitle: 'CA豁免继承方案',
                  mention: '@[CA豁免继承方案](dsh-session:InNlc3MtcmVmLTEi)',
                  sameWorkspace: true,
                  createdAt: Date.now() - 120000,
                },
                {
                  sessionId: 'sess-ref-2',
                  label: 'dsh-precheck 界面优化',
                  displayTitle: 'dsh-precheck 界面优化',
                  mention: '@[dsh-precheck 界面优化](dsh-session:InNlc3MtcmVmLTIi)',
                  sameWorkspace: false,
                  cwd: '/Users/dev/precheck',
                  createdAt: Date.now() - 3600000,
                },
              ];
              const items = q ? all.filter((item) => item.label.toLowerCase().includes(q.toLowerCase())) : all;
              return { ok: true, value: items };
            },
          };
        }
        if (key === 'remote:fileReferences' || key === 'remote.fileReferences') {
          return {
            list: async (_sid, q) => {
              const all = [
                { path: 'src', kind: 'directory' },
                { path: 'package.json', kind: 'file' },
              ];
              const items = q ? all.filter((item) => item.path.includes(q)) : all;
              return { ok: true, value: items };
            },
          };
        }
        if (key === 'remote:pluginManager' || key === 'remote.pluginManager') {
          return {
            listBundles: async () => ({
              ok: true,
              value: [
                {
                  name: 'dsh-mem0',
                  installed: true,
                  meta: { title: { zh: 'Mem0 长期记忆' }, description: { zh: '本地 SQLite 长期记忆' } },
                },
              ],
            }),
          };
        }
        if (key === 'conversation') return fakeCtx.conversation;
        return undefined;
      },
      sessions: {
        list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} },
        binding: () => ({
          session: {
            sessionId: 'sess-smoke',
            getSnapshot: () => ({ running: false, subagent: null }),
            prompt: async () => ({ ok: true, value: { accepted: true } }),
          },
        }),
      },
      sidebarRight: {
        mounted: { getSnapshot: () => 'sess-smoke', subscribe: () => () => {} },
        openTab: () => {},
      },
      slots: {
        inject: (_name, fn) => { fn(); return () => {}; },
        register: (meta, comp) => {
          if (meta && meta.children && typeof meta.children === 'object') {
            for (const childKey of Object.keys(meta.children)) {
              if (alreadyDeclaredSlots.has(childKey)) {
                throw new Error(\`slot "\${childKey}" is already declared\`);
              }
              alreadyDeclaredSlots.add(childKey);
            }
          }
          const list = slotsByName.get(meta.name) || [];
          list.push({ meta, comp });
          slotsByName.set(meta.name, list);
          return () => {};
        },
      },
    };

    plugin.apply(fakeCtx);

    const userNodeEntry = (slotsByName.get('conversation.chat.node') || []).find((e) => e.meta.key === 'user');
    const sugEntry = (slotsByName.get('conversation.input.dock') || []).find((e) => e.meta.id === 'dsh-margin-prompt-suggestions');
    const dockEntry = (slotsByName.get('conversation.input.dock') || []).find((e) => e.meta.id === 'dsh-side-composer-notes');
    assertCheck('registered user node, prompt-suggestions, and composer-notes slots', Boolean(userNodeEntry && sugEntry && dockEntry));

    // ---- Test 1: Inline Edit shows [💬 2 条注释 ×] capsule & /skill flips UPWARD above composer ----
    const annotatedMsg = [
      '<!-- dsh-side-notes:start -->',
      '[附带 2 条注释]',
      '',
      '1. (助手回复)',
      '所选文本：',
      '> 第一段被批注的文本',
      '用户评论：请优化这里',
      '',
      '2. (助手回复)',
      '所选文本：',
      '> 第二段被批注的文本',
      '用户评论：补单测',
      '<!-- dsh-side-notes:end -->',
      '',
      '帮我改一下',
    ].join('\\n');

    const UserNode = userNodeEntry.comp;
    window.__SmokeMount('user-edit', document.getElementById('editor-host'), () =>
      window.__SmokeReact.createElement(UserNode, {
        sessionId: 'sess-smoke',
        node: { key: 'u1', kind: 'user', location: { turn: 1 }, data: { seq: 1, messageId: 'msg-u1', source: { kind: 'user' }, content: [{ type: 'text', text: annotatedMsg }] } },
        renderFactorySlot: () => window.__SmokeReact.createElement('div', { className: 'native-bubble' }, 'rendered'),
        loadImage: Object.assign(async () => 'blob:x', { peek: () => null }),
        useSession: (sel) => sel({ running: false, removed: false, subagent: null }),
        useChat: (sel) => sel({ timeline: { turnOrder: [1] } }),
      }),
    );

    assertCheck(
      'shadowing conversation.chat.node(user) does not re-declare built-in child slots (respects SlotCore single-declarer rule)',
      Boolean(!userNodeEntry.meta.children || (!userNodeEntry.meta.children['conversation.chat.user.before'] && !userNodeEntry.meta.children['conversation.chat.user-actions'])),
    );

    const editBtn = document.querySelector('#editor-host button[aria-label="编辑"]');
    assertCheck('edit button renders on latest user message', Boolean(editBtn));
    editBtn.click();
    await new Promise((r) => setTimeout(r, 20));

    const notesCapsule = document.querySelector('#editor-host [data-dsh-side-ui="edit-notes-capsule"]');
    const capsuleRect = notesCapsule ? notesCapsule.getBoundingClientRect() : null;
    const editorTa = document.querySelector('#editor-host textarea.dsh-side-user-editor-textarea');
    assertCheck(
      'edit box displays [💬 2 条注释 ×] capsule with visible geometry',
      Boolean(notesCapsule && capsuleRect.width > 40 && capsuleRect.height > 20 && notesCapsule.textContent.includes('2')),
      capsuleRect ? \`\${Math.round(capsuleRect.width)}x\${Math.round(capsuleRect.height)}\` : 'missing',
    );
    assertCheck(
      'edit textarea keeps clean user body text without raw HTML comment markers',
      Boolean(editorTa && editorTa.value === '帮我改一下' && !editorTa.value.includes('dsh-side-notes')),
      editorTa ? editorTa.value : 'missing',
    );

    // Trigger '/' skill lookup near bottom composer and verify UPWARD placement above composer!
    editorTa.focus();
    editorTa.value = '帮我改一下 /';
    editorTa.setSelectionRange(editorTa.value.length, editorTa.value.length);
    editorTa.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));

    const skillPopover = document.body.querySelector('[data-dsh-side-ui="edit-skill-popover"]');
    const composerRect = document.getElementById('composer-seat').getBoundingClientRect();
    const popRect = skillPopover ? skillPopover.getBoundingClientRect() : null;
    assertCheck(
      '/skill popover portals to document.body and flips UPWARD above composer without clipping',
      Boolean(skillPopover && skillPopover.getAttribute('data-placement') === 'top' && popRect && popRect.bottom <= composerRect.top + 2),
      popRect ? \`placement=\${skillPopover.getAttribute('data-placement')} popBottom=\${Math.round(popRect.bottom)} composerTop=\${Math.round(composerRect.top)}\` : 'missing popover',
    );
    const userOnlyBadge = skillPopover ? skillPopover.querySelector('.dsh-side-user-skill-badge') : null;
    assertCheck(
      '/skill popover marks modelInvocable=false skills with manual-only badge',
      Boolean(userOnlyBadge && userOnlyBadge.textContent.includes('仅手动触发')),
      userOnlyBadge ? userOnlyBadge.textContent : 'missing badge',
    );

    // Trigger '@' session/file lookup in inline edit and verify upward portal, chip creation, and canonical wire serialization!
    const editorTaRef = document.querySelector('#editor-host textarea.dsh-side-user-editor-textarea');
    editorTaRef.focus();
    editorTaRef.value = '帮我结合 @';
    editorTaRef.setSelectionRange(editorTaRef.value.length, editorTaRef.value.length);
    editorTaRef.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));

    const refPopover = document.body.querySelector('[data-dsh-side-ui="edit-reference-popover"]');
    const refPopRect = refPopover ? refPopover.getBoundingClientRect() : null;
    const refOptions = refPopover ? refPopover.querySelectorAll('[role="option"]') : [];
    const refTabs = refPopover ? refPopover.querySelectorAll('[role="tab"]') : [];
    assertCheck(
      '@reference popover portals to document.body, flips UPWARD above composer, and lists sessions + files + plugins',
      Boolean(refPopover && refPopover.getAttribute('data-placement') === 'top' && refPopRect && refPopRect.bottom <= composerRect.top + 2 && refOptions.length === 5 && refTabs.length === 4),
      refPopRect ? \`placement=\${refPopover.getAttribute('data-placement')} options=\${refOptions.length} tabs=\${refTabs.length}\` : 'missing popover',
    );

    // Pick the first session candidate ('CA豁免继承方案')
    refOptions[0]?.click();
    await new Promise((r) => setTimeout(r, 40));
    const editorTaAfterPick = document.querySelector('#editor-host textarea.dsh-side-user-editor-textarea');
    const refChips = document.querySelectorAll('#editor-host [data-dsh-side-edit-ref]');
    assertCheck(
      'picking @session inserts readable @label in textarea and renders session ref chip above textarea',
      Boolean(editorTaAfterPick && editorTaAfterPick.value === '帮我结合 @CA豁免继承方案 ' && refChips.length === 1 && refChips[0].textContent.includes('CA豁免继承方案')),
      \`ta="\${editorTaAfterPick ? editorTaAfterPick.value : ''}" chips=\${refChips.length}\`,
    );

    // Also type '@mem0' to pick an installed @plugin reference and verify both session + plugin chips coexist!
    editorTaAfterPick.focus();
    editorTaAfterPick.value = '帮我结合 @CA豁免继承方案 检查 @mem0';
    editorTaAfterPick.setSelectionRange(editorTaAfterPick.value.length, editorTaAfterPick.value.length);
    editorTaAfterPick.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const pluginPop = document.body.querySelector('[data-dsh-side-ui="edit-reference-popover"]');
    const pluginOpt = pluginPop ? pluginPop.querySelector('[role="option"]') : null;
    pluginOpt?.click();
    await new Promise((r) => setTimeout(r, 40));
    const bothChips = document.querySelectorAll('#editor-host [data-dsh-side-edit-ref]');
    const pluginChip = document.querySelector('#editor-host [data-dsh-side-edit-ref-kind="plugin"]');
    assertCheck(
      'picking @plugin inserts readable @label and renders distinct plugin chip alongside session chip',
      Boolean(bothChips.length === 2 && pluginChip && pluginChip.textContent.includes('Mem0 长期记忆')),
      \`chips=\${bothChips.length} plugin=\${pluginChip ? pluginChip.textContent : 'none'}\`,
    );

    // ---- Test 2: Notes-only message edit shows capsule and empty textarea ----
    const notesOnlyMsg = [
      '<!-- dsh-side-notes:start -->',
      '[附带 1 条注释]',
      '',
      '1. (助手回复)',
      '所选文本：',
      '> 只有注释没有正文',
      '用户评论：直接改',
      '<!-- dsh-side-notes:end -->',
    ].join('\\n');
    window.__SmokeMount('notes-only', document.getElementById('notes-only-host'), () =>
      window.__SmokeReact.createElement(UserNode, {
        sessionId: 'sess-smoke',
        node: { key: 'u2', location: { turn: 2 }, data: { seq: 2, content: [{ type: 'text', text: notesOnlyMsg }] } },
        renderFactorySlot: () => window.__SmokeReact.createElement('div', null, 'notes-only'),
        loadImage: Object.assign(async () => 'blob:x', { peek: () => null }),
        useSession: (sel) => sel({ running: false, removed: false, subagent: null }),
        useChat: (sel) => sel({ timeline: { turnOrder: [2] } }),
      }),
    );
    document.querySelector('#notes-only-host button[aria-label="编辑"]').click();
    await new Promise((r) => setTimeout(r, 20));
    const onlyCapsule = document.querySelector('#notes-only-host [data-dsh-side-ui="edit-notes-capsule"]');
    const onlyTa = document.querySelector('#notes-only-host textarea');
    assertCheck(
      'notes-only message edit shows capsule and leaves textarea empty (no raw markers)',
      Boolean(onlyCapsule && onlyTa && onlyTa.value === ''),
      onlyTa ? \`ta="\${onlyTa.value.slice(0, 40)}"\` : 'missing',
    );

    // ---- Test 3: Prompt Suggestions Liquid Glass + Shift+Click multi-select ----
    let composerDraft = '';
    const SugBar = sugEntry.comp;
    window.__SmokeMount('sug-bar', document.getElementById('suggestions-host'), () =>
      window.__SmokeReact.createElement(SugBar, {
        sessionId: 'sess-smoke',
        useSession: (sel) => sel({ running: false, removed: false, subagent: null }),
        useInput: (sel) => sel({ draft: composerDraft }),
        useChat: (sel) => sel({
          order: ['a1'],
          nodes: {
            get: () => ({
              kind: 'assistant-step',
              visibility: 'visible',
              anchorSeq: 10,
              data: { status: 'settled', turn: 2, step: 1, blocks: [{ kind: 'text', text: '已完成。' }] },
            }),
          },
        }),
        inputActions: {
          setDraft: (next) => { composerDraft = next; window.__SmokeRerender(); },
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 120));

    const chips = document.querySelectorAll('#suggestions-host [data-dsh-side-suggestion]');
    const feImages = document.querySelectorAll('#suggestions-host feImage');
    const prismBorders = document.querySelectorAll('#suggestions-host .dsh-side-lg-border');
    assertCheck('PromptSuggestionsBar renders 3 Liquid Glass chips with Snell feImage + prism border', chips.length === 3 && feImages.length === 3 && prismBorders.length === 3, \`chips=\${chips.length} feImages=\${feImages.length} borders=\${prismBorders.length}\`);
    assertCheck('Snell displacement map href is valid PNG data URL', feImages[0]?.getAttribute('href')?.startsWith('data:image/png;base64,'));

    // Shift+Click first chip -> darkened picked state + split ↑ button + draft sync!
    chips[0].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    await new Promise((r) => setTimeout(r, 40));
    const pickedChips = document.querySelectorAll('#suggestions-host [data-picked="true"]');
    const sendArrows = document.querySelectorAll('#suggestions-host .dsh-side-suggestion-send');
    assertCheck(
      'Shift+Click darkens chip, enables split ↑ send button, and writes option into composer',
      pickedChips.length === 1 && sendArrows.length === 3 && composerDraft === '改回 still_true，并补上任务提示',
      \`picked=\${pickedChips.length} arrows=\${sendArrows.length} draft="\${composerDraft}"\`,
    );

    // ---- Test 4: Pasted image + pending annotation + Enter sends BOTH together ----
    smokeAnnotations = [{
      id: 'smoke-note-1',
      sessionId: 'sess-smoke',
      status: 'open',
      selectedText: '被批注的一段文本',
      comment: '照着图片改',
      tag: 'comment',
      anchor: {},
    }];
    let dockInputState = { draft: '', attachmentIds: ['pasted-img-smoke'], phase: 'plain' };
    const ComposerNotesDock = dockEntry.comp;
    window.__SmokeMount('notes-dock', document.getElementById('notes-dock-host'), () =>
      window.__SmokeReact.createElement(ComposerNotesDock, {
        sessionId: 'sess-smoke',
        useInput: (sel) => sel(dockInputState),
        inputActions: {
          submit: () => {
            void fakeCtx.conversation.sendSession(
              { sessionId: 'sess-smoke' },
              dockInputState.draft,
              dockInputState.attachmentIds,
              'queue',
            );
          },
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 80));

    const composerBox = document.getElementById('composer-box');
    composerBox.textContent = '';
    let nativeEnterReached = false;
    const onNativeComposerKeyDown = (ev) => {
      if (ev.key === 'Enter' && !ev.defaultPrevented && dockInputState.attachmentIds.length > 0) {
        nativeEnterReached = true;
        void fakeCtx.conversation.sendSession(
          { sessionId: 'sess-smoke' },
          dockInputState.draft,
          dockInputState.attachmentIds,
          'queue',
        );
      }
    };
    composerBox.addEventListener('keydown', onNativeComposerKeyDown);
    const enterWithImgEv = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    composerBox.dispatchEvent(enterWithImgEv);
    await new Promise((r) => setTimeout(r, 80));
    composerBox.removeEventListener('keydown', onNativeComposerKeyDown);

    const firstSent = fakeCtx.conversation.__calls[0];
    assertCheck(
      'Pasted image + pending annotation + Enter does not hijack native submit and sends BOTH image and annotation',
      Boolean(
        nativeEnterReached
        && !enterWithImgEv.defaultPrevented
        && firstSent
        && firstSent.attachmentIds.length === 1
        && firstSent.attachmentIds[0] === 'pasted-img-smoke'
        && firstSent.text.includes('<!-- dsh-side-notes:start -->')
        && firstSent.text.includes('照着图片改')
      ),
      firstSent ? \`nativeEnter=\${nativeEnterReached} atts=\${JSON.stringify(firstSent.attachmentIds)} hasNotes=\${firstSent.text.includes('dsh-side-notes')}\` : 'no sendSession call',
    );

    // Now clear image and add a fresh annotation: empty composer + Enter MUST still send annotation alone!
    smokeAnnotations = [{
      id: 'smoke-note-2',
      sessionId: 'sess-smoke',
      status: 'open',
      selectedText: '纯注释',
      comment: '空框回车发送',
      tag: 'comment',
      anchor: {},
    }];
    dockInputState = { draft: '', attachmentIds: [], phase: 'plain' };
    // Switch sessionId briefly to trigger controller.refresh('sess-smoke') cleanly.
    window.__SmokeMount('notes-dock', document.getElementById('notes-dock-host'), () =>
      window.__SmokeReact.createElement(ComposerNotesDock, {
        sessionId: 'sess-smoke-empty',
        useInput: (sel) => sel(dockInputState),
      }),
    );
    await new Promise((r) => setTimeout(r, 20));
    window.__SmokeMount('notes-dock', document.getElementById('notes-dock-host'), () =>
      window.__SmokeReact.createElement(ComposerNotesDock, {
        sessionId: 'sess-smoke',
        useInput: (sel) => sel(dockInputState),
      }),
    );
    await new Promise((r) => setTimeout(r, 80));
    const enterEmptyEv = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    composerBox.dispatchEvent(enterEmptyEv);
    await new Promise((r) => setTimeout(r, 80));
    const secondSent = fakeCtx.conversation.__calls[1];
    assertCheck(
      'Empty composer (no image, no text) + pending annotation + Enter still sends annotation directly',
      Boolean(
        enterEmptyEv.defaultPrevented
        && secondSent
        && secondSent.attachmentIds.length === 0
        && secondSent.text.includes('空框回车发送')
      ),
      secondSent ? \`prevented=\${enterEmptyEv.defaultPrevented} atts=\${JSON.stringify(secondSent.attachmentIds)}\` : \`prevented=\${enterEmptyEv.defaultPrevented} no second send\`,
    );

    // ---- Test 5: Main-chat + Side-chat annotation pin hover card & inline edit ----
    const overlayEntry = (slotsByName.get('shell.overlay') || []).find((e) => e.meta.id === 'dsh-side-selection-overlay');
    const mainMsgEl = document.createElement('div');
    mainMsgEl.setAttribute('data-text-interaction-source', '1');
    mainMsgEl.style.cssText = 'position:fixed;left:40px;top:140px;width:420px;height:40px;';
    mainMsgEl.textContent = '这是主对话高亮文本用来测试气泡';
    document.body.appendChild(mainMsgEl);

    const sideRootEl = document.createElement('div');
    sideRootEl.setAttribute('data-sidebar-chat', '');
    sideRootEl.setAttribute('data-dsh-side-chat', '');
    sideRootEl.setAttribute('data-dsh-side-session-id', 'sess-side-1');
    sideRootEl.style.cssText = 'position:fixed;right:20px;top:140px;width:360px;height:260px;';
    const sideScrollEl = document.createElement('div');
    sideScrollEl.setAttribute('data-conversation-scroll', '1');
    sideScrollEl.style.cssText = 'width:100%;height:100%;';
    sideScrollEl.textContent = '这是侧边对话高亮文本用来测试浮窗';
    sideRootEl.appendChild(sideScrollEl);
    document.body.appendChild(sideRootEl);

    const overlayHost = document.createElement('div');
    overlayHost.id = 'overlay-host';
    document.body.appendChild(overlayHost);

    smokeSideChats = [{ sideSessionId: 'sess-side-1', parentSessionId: 'sess-smoke' }];
    smokeAnnotations = [{
      id: 'pin-main-1',
      sessionId: 'sess-smoke',
      status: 'open',
      selectedText: '主对话高亮文本',
      comment: '主对话原始评论',
      tag: 'comment',
      anchor: { exact: '主对话高亮文本', prefix: '这是', suffix: '用来测试气泡', sourceKind: 'chat' },
    }];
    smokeSideAnnotations = [{
      id: 'pin-side-1',
      sessionId: 'sess-side-1',
      status: 'open',
      selectedText: '侧边对话高亮文本',
      comment: '侧边原始评论',
      tag: 'comment',
      anchor: { exact: '侧边对话高亮文本', prefix: '这是', suffix: '用来测试浮窗', sourceKind: 'sidebar' },
    }];
    // Refresh side-chat bundle via ComposerNotesDock so controller holds sess-side-1 annotations.
    const sideDockHost = document.createElement('div');
    document.body.appendChild(sideDockHost);
    window.__SmokeMount('side-notes-dock', sideDockHost, () =>
      window.__SmokeReact.createElement(ComposerNotesDock, { sessionId: 'sess-side-1' }),
    );
    window.__SmokeMount('selection-overlay', overlayHost, () =>
      window.__SmokeReact.createElement(overlayEntry.comp, {}),
    );
    await new Promise((r) => setTimeout(r, 220));

    const renderedPins = [...document.querySelectorAll('[data-dsh-side-ui="annotation-pin"]')];
    const sidePin = renderedPins.find((el) => (el.getAttribute('aria-label') || '').includes('侧边原始评论'));
    assertCheck(
      'SelectionOverlay renders numbered pins for BOTH main chat and side chat',
      renderedPins.length === 2 && Boolean(sidePin),
      \`pins=\${renderedPins.length}\`,
    );

    // Hover the side-chat pin -> floating preview card opens inside viewport
    if (sidePin) {
      sidePin.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      sidePin.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }));
    }
    await new Promise((r) => setTimeout(r, 60));
    const pinCard = document.querySelector('[data-dsh-side-ui="annotation-pin-card"]');
    const pinCardRect = pinCard ? pinCard.getBoundingClientRect() : null;
    assertCheck(
      'Hovering side-chat pin opens floating card with comment inside viewport',
      Boolean(
        pinCard
        && pinCard.textContent.includes('侧边对话高亮文本')
        && pinCard.textContent.includes('侧边原始评论')
        && pinCardRect
        && pinCardRect.left >= 8
        && pinCardRect.right <= window.innerWidth - 4
      ),
      pinCardRect ? \`left=\${Math.round(pinCardRect.left)} right=\${Math.round(pinCardRect.right)}\` : 'no pin card',
    );

    // Click Edit button inside side-chat pin card, update comment, and save
    const pinEditBtn = pinCard?.querySelector('.dsh-side-dock-item-actions button');
    pinEditBtn?.click();
    await new Promise((r) => setTimeout(r, 40));
    const pinTa = document.querySelector('[data-dsh-side-ui="annotation-pin-card"] textarea.dsh-side-textarea');
    if (pinTa) {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(pinTa, '侧边已修改评论');
      pinTa.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await new Promise((r) => setTimeout(r, 30));
    const pinSaveBtn = document.querySelector('[data-dsh-side-ui="annotation-pin-card"] .dsh-side-btn--primary');
    pinSaveBtn?.click();
    await new Promise((r) => setTimeout(r, 80));
    const updatedCardText = document.querySelector('[data-dsh-side-ui="annotation-pin-card"]')?.textContent || '';
    assertCheck(
      'Inline edit inside side-chat pin card persists and updates displayed comment immediately',
      updatedCardText.includes('侧边已修改评论') && smokeSideAnnotations[0]?.comment === '侧边已修改评论',
      \`stored="\${smokeSideAnnotations[0]?.comment || ''}"\`,
    );

    // ---- Test 6: Saving edited message with @session reference serializes canonical dsh-session: URI ----
    const callsBeforeSave = fakeCtx.conversation.__calls.length;
    const editSaveBtn = document.querySelector('#editor-host .dsh-side-user-editor-actions .dsh-side-btn--primary');
    editSaveBtn?.click();
    await new Promise((r) => setTimeout(r, 80));
    const resendCall = fakeCtx.conversation.__calls[callsBeforeSave];
    assertCheck(
      'saving edited message serializes @session AND @plugin to canonical wire mentions while preserving notes',
      Boolean(
        resendCall
        && resendCall.text.includes('@[CA豁免继承方案](dsh-session:InNlc3MtcmVmLTEi)')
        && resendCall.text.includes('@[Mem0 长期记忆](dsh-plugin:dsh-mem0)')
        && resendCall.text.includes('<!-- dsh-side-notes:start -->')
      ),
      resendCall ? resendCall.text.slice(-130) : 'no resend call',
    );

    assertCheck('Zero console errors or uncaught exceptions during real-DOM smoke run', smokeErrors.length === 0, smokeErrors.join(' | '));
  } catch (err) {
    checks.push({ name: 'fatal', ok: false, detail: String(err?.stack || err) });
  }

  document.getElementById('smoke-result').textContent = JSON.stringify({
    passed: checks.every((c) => c.ok),
    checks,
  }, null, 2);
})();
</script>
</body>
</html>`;

writeFileSync(htmlPath, html, 'utf8');

let dom = '';
try {
  dom = execFileSync(chromePath, [
    '--headless=new',
    '--disable-gpu',
    '--virtual-time-budget=2500',
    '--window-size=1280,800',
    '--dump-dom',
    `file://${htmlPath}`,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
} catch (err) {
  // Chrome on macOS with enterprise dylibs may emit stdout before exit signal; parse stdout if present.
  dom = String(err.stdout || '');
} finally {
  rmSync(tmpDir, { recursive: true, force: true });
}

const match = /<pre id="smoke-result">([\s\S]*?)<\/pre>/.exec(dom);
if (!match) {
  console.error('Browser smoke failed: could not capture #smoke-result from headless Chrome.');
  process.exit(1);
}

const decoded = match[1]
  .replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');
const report = JSON.parse(decoded);

for (const c of report.checks) {
  const icon = c.ok ? '✔' : '✖';
  console.log(`${icon} ${c.name}${c.detail ? ` (${c.detail})` : ''}`);
}

if (!report.passed) {
  process.exit(1);
}
console.log(`Browser smoke passed (${report.checks.length}/${report.checks.length} real-Chromium checks).`);
