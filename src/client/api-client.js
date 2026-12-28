import {
  ANNOTATIONS_KIND,
  API_PATH,
  SIDE_CHAT_KIND,
  buildSideChatAddress,
} from '../shared/constants.js';
import { buildForkTitle, chooseForkStrategy } from '../shared/fork-context.js';
import { formatAttachedAnnotationsForSend, formatBlockquote } from '../shared/review-formatter.js';
import {
  groupVisualAnnotationsForImageExport,
  normalizeVisualMeta,
} from '../shared/visual-annotation.js';
import {
  canvasToImageFile,
  renderAnnotatedGroupToCanvas,
} from './document-annotate.js';

const LOCAL_CACHE_PREFIX = 'dsh-side.v1.bundle.';
const ALL_SIDE_CHAT_IDS_KEY = 'dsh-side.v1.allSideChatIds';
const ATTACH_VISUAL_IMAGES_KEY = 'dsh-side.v1.attachVisualImages';
const PROMPT_SUGGESTIONS_ENABLED_KEY = 'dsh-side.v1.promptSuggestionsEnabled';
const SUPPORTED_IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

function readPromptSuggestionsPref() {
  try {
    const raw = window.localStorage.getItem(PROMPT_SUGGESTIONS_ENABLED_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // Ignore storage errors.
  }
  return true;
}

function writePromptSuggestionsPref(enabled) {
  try {
    window.localStorage.setItem(PROMPT_SUGGESTIONS_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
}

function resolveImageMediaTypeFromFile(mediaType, name) {
  const normalized = typeof mediaType === 'string' ? mediaType.trim().toLowerCase() : '';
  if (SUPPORTED_IMAGE_MEDIA_TYPES.has(normalized)) return normalized;
  if (normalized === 'image/jpg') return 'image/jpeg';
  const ext = typeof name === 'string' ? name.toLowerCase().split('.').pop() : '';
  switch (ext) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    default: return '';
  }
}

async function readBlobAsUint8Array(blob) {
  if (!blob) throw new Error('Attachment data is unavailable');
  if (blob instanceof Uint8Array) return blob;
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof FileReader === 'function') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result));
      reader.onerror = () => reject(reader.error || new Error('Failed to read attachment bytes'));
      reader.readAsArrayBuffer(blob);
    });
  }
  throw new Error('Unable to read attachment bytes in this runtime');
}

function readAttachVisualImagesPref() {
  try {
    const raw = window.localStorage.getItem(ATTACH_VISUAL_IMAGES_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // Ignore storage errors.
  }
  return true;
}

function writeAttachVisualImagesPref(enabled) {
  try {
    window.localStorage.setItem(ATTACH_VISUAL_IMAGES_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
}

function readAllSideChatIds() {
  try {
    const raw = window.localStorage.getItem(ALL_SIDE_CHAT_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return new Set(parsed.filter((x) => typeof x === 'string' && x));
  } catch {
    // Ignore storage errors.
  }
  return new Set();
}

function writeAllSideChatIds(set) {
  try {
    window.localStorage.setItem(ALL_SIDE_CHAT_IDS_KEY, JSON.stringify([...set]));
  } catch {
    // Ignore storage errors.
  }
}

function readLocalBundle(sessionId) {
  try {
    const raw = window.localStorage.getItem(`${LOCAL_CACHE_PREFIX}${sessionId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed;
  } catch {
    // Ignore storage errors.
  }
  return null;
}

function writeLocalBundle(sessionId, bundle) {
  try {
    window.localStorage.setItem(`${LOCAL_CACHE_PREFIX}${sessionId}`, JSON.stringify(bundle));
  } catch {
    // Ignore storage quota errors.
  }
}

function emptyBundle(sessionId) {
  return {
    sessionId,
    annotations: [],
    parentAnnotations: [],
    sideChats: [],
    forkInfo: null,
    hiddenTurns: [],
    promptSuggestions: null,
    settings: null,
  };
}

export function resolveActiveLocaleCode(ctx) {
  try {
    const snap = ctx.locale?.getLocale?.();
    const raw = typeof snap === 'string'
      ? snap
      : (snap?.active || snap?.locale || snap?.language || ctx.locale?.current?.getSnapshot?.() || document?.documentElement?.lang || 'zh');
    return String(raw).toLowerCase().startsWith('en') ? 'en' : 'zh';
  } catch {
    return 'zh';
  }
}

export function uint8ArrayToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(view.buffer, view.byteOffset, view.byteLength).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < view.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, view.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export class SideClientController {
  constructor(ctx) {
    this.ctx = ctx;
    this.conversation = typeof ctx.get === 'function' ? (ctx.get('conversation') || null) : null;
    this.uiWorkspace = typeof ctx.get === 'function' ? (ctx.get('uiWorkspace') || null) : null;
    this.fileUpload = typeof ctx.get === 'function' ? (ctx.get('fileUpload') || null) : (ctx.fileUpload || null);
    this.bundles = new Map();
    this.loading = new Set();
    this.loadingStartedAt = new Map();
    this.refreshQueued = new Set();
    this.listeners = new Set();
    this.forkInFlight = new Map();
    this.inputActionsBySession = new Map();
    this.knownSideChatIds = readAllSideChatIds();
    this.discardedSideChatIds = new Set();
    this.supportsNativeSideOrigin = true;
    this.supportsHostSideFork = true;
    this.attachVisualImages = readAttachVisualImagesPref();
    this.promptSuggestionsEnabled = readPromptSuggestionsPref();
    this.visualBaseSnapshots = new Map();
    this.visualThumbsByAnnotationId = new Map();
    this.localVisualMetaByAnnotationId = new Map();
    this.globalHydrated = false;
    this.offline = false;
    this.lastError = '';
    this.disposed = false;
  }

  _rememberSideChatIds(ids) {
    let changed = false;
    for (const id of ids || []) {
      if (typeof id === 'string' && id && !this.discardedSideChatIds.has(id) && !this.knownSideChatIds.has(id)) {
        this.knownSideChatIds.add(id);
        changed = true;
      }
    }
    if (changed) writeAllSideChatIds(this.knownSideChatIds);
  }

  _forgetSideChatId(sideSessionId) {
    if (!sideSessionId) return;
    if (this.knownSideChatIds.delete(sideSessionId)) {
      writeAllSideChatIds(this.knownSideChatIds);
    }
    for (const [key, bundle] of this.bundles.entries()) {
      if (!bundle) continue;
      const filtered = (bundle.sideChats || []).filter((item) => item.sideSessionId !== sideSessionId);
      const nextFork = bundle.forkInfo?.sideSessionId === sideSessionId ? null : bundle.forkInfo;
      if (filtered.length !== (bundle.sideChats || []).length || nextFork !== bundle.forkInfo) {
        const nextBundle = { ...bundle, sideChats: filtered, forkInfo: nextFork };
        this.bundles.set(key, nextBundle);
        writeLocalBundle(key, nextBundle);
      }
    }
  }

  getAllSideChatIds() {
    return [...this.knownSideChatIds].filter((id) => !this.discardedSideChatIds.has(id));
  }

  isKnownSideChat(sideSessionId) {
    return Boolean(sideSessionId) && this.knownSideChatIds.has(sideSessionId) && !this.discardedSideChatIds.has(sideSessionId);
  }

  resolveParentSessionId(sideSessionId) {
    if (!sideSessionId) return null;
    const bundleParent = this.getBundle(sideSessionId)?.forkInfo?.parentSessionId;
    if (bundleParent) return bundleParent;
    try {
      const summary = this.ctx.sessions?.list?.getSnapshot?.()?.byId?.[sideSessionId];
      if (summary?.origin === 'side' && summary.parentId) return summary.parentId;
    } catch { /* ignore */ }
    return null;
  }

  async insertSideReplyIntoMain(sideSessionId, text) {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!sideSessionId || !trimmed) return false;
    const parentId = this.resolveParentSessionId(sideSessionId);
    if (!parentId) return false;
    const listSnap = this.ctx.sessions?.list?.getSnapshot?.();
    if (listSnap?.byId && !listSnap.byId[parentId]) return false;
    const archived = this.ctx.workspaces?.list?.getSnapshot?.()?.archivedSessionIds;
    if (Array.isArray(archived) && archived.includes(parentId)) return false;

    const mounted = this.ctx.sidebarRight?.mounted?.getSnapshot?.();
    const uiWorkspace = this.uiWorkspace || (typeof this.ctx.get === 'function' ? this.ctx.get('uiWorkspace') : null);
    if ((mounted !== parentId || !this.ctx.sessions?.binding?.(parentId)) && typeof uiWorkspace?.openSession === 'function') {
      uiWorkspace.openSession(parentId);
    }

    let inserted = false;
    const binding = this.ctx.sessions?.binding?.(parentId);
    const conv = this.conversation || (typeof this.ctx.get === 'function' ? this.ctx.get('conversation') : null);
    if (binding?.ctx && typeof conv?.input?.for === 'function') {
      try {
        const input = conv.input.for(binding.ctx);
        if (typeof input?.insertQuote === 'function') {
          inserted = Boolean(input.insertQuote(trimmed));
        }
      } catch {
        inserted = false;
      }
    }
    if (!inserted) {
      inserted = await this.injectPromptIntoSession(parentId, formatBlockquote(trimmed));
    }
    if (inserted) {
      try {
        if (typeof this.ctx.sidebarRight?.isFullscreen === 'function' && this.ctx.sidebarRight.isFullscreen()) {
          this.ctx.sidebarRight.exitFullscreen?.();
        }
      } catch { /* ignore */ }
    }
    return inserted;
  }

  async discardSideChat(sideSessionId) {
    if (!sideSessionId || this.discardedSideChatIds.has(sideSessionId)) {
      return;
    }
    this.discardedSideChatIds.add(sideSessionId);
    this._forgetSideChatId(sideSessionId);
    this._notify();
    try {
      await this._post({ action: 'sidechat.discard', sideSessionId });
    } catch {
      // Fallback when running against a pre-restart Host without sidechat.discard:
      // archive directly via Client workspaces service + unlink from SideStore.
      try {
        const workspaces = typeof this.ctx.get === 'function' ? this.ctx.get('workspaces') : this.ctx.workspaces;
        if (workspaces && typeof workspaces.archiveSession === 'function') {
          await workspaces.archiveSession(sideSessionId, { stopActivity: true });
        }
      } catch { /* ignore */ }
      try {
        await this._post({ action: 'sidechat.unlink', sideSessionId });
      } catch { /* ignore */ }
    }
  }

  registerInputActions(sessionId, inputActions) {
    if (!sessionId || !inputActions) return () => {};
    this.inputActionsBySession.set(sessionId, inputActions);
    return () => {
      if (this.inputActionsBySession.get(sessionId) === inputActions) {
        this.inputActionsBySession.delete(sessionId);
      }
    };
  }

  async insertQuoteIntoSession(sessionId, selectedText) {
    const text = typeof selectedText === 'string' ? selectedText.trim() : '';
    if (!sessionId || !text) return false;
    const actions = this.inputActionsBySession.get(sessionId);
    if (actions && typeof actions.insertQuote === 'function') {
      try {
        if (actions.insertQuote(text)) return true;
      } catch {
        // Fall back to draft blockquote insertion below.
      }
    }
    const quoted = formatBlockquote(text);
    if (!quoted) return false;
    return this.injectPromptIntoSession(sessionId, `${quoted}\n\n`);
  }

  setConversation(service) {
    this.conversation = service || null;
    this._notify();
  }

  setUiWorkspace(service) {
    this.uiWorkspace = service || null;
    this._notify();
  }

  setFileUpload(service) {
    this.fileUpload = service || null;
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  _notify() {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* isolate listener failure */ }
    }
  }

  getBundle(sessionId) {
    if (!sessionId) return emptyBundle('');
    let bundle = this.bundles.get(sessionId);
    if (!bundle) {
      bundle = readLocalBundle(sessionId) || emptyBundle(sessionId);
      this.bundles.set(sessionId, bundle);
    }
    return bundle;
  }

  getAttachVisualImages() {
    return this.attachVisualImages !== false;
  }

  setAttachVisualImages(enabled) {
    const next = Boolean(enabled);
    if (this.attachVisualImages === next) return;
    this.attachVisualImages = next;
    writeAttachVisualImagesPref(next);
    this._notify();
  }

  getPromptSuggestionsEnabled() {
    return this.promptSuggestionsEnabled !== false;
  }

  async setPromptSuggestionsEnabled(enabled) {
    const next = Boolean(enabled);
    this.promptSuggestionsEnabled = next;
    writePromptSuggestionsPref(next);
    this._notify();
    try {
      await this._post({ action: 'settings.update', promptSuggestionsEnabled: next });
    } catch {
      // Keep local preference even if host is momentarily unavailable.
    }
    return next;
  }

  getPromptSuggestions(sessionId) {
    if (!sessionId || !this.getPromptSuggestionsEnabled()) return null;
    const bundle = this.getBundle(sessionId);
    const entry = bundle?.promptSuggestions;
    if (!entry || !Array.isArray(entry.options) || entry.options.length === 0) return null;
    return entry;
  }

  async clearPromptSuggestions(sessionId) {
    if (!sessionId) return;
    const current = this.getBundle(sessionId);
    if (current?.promptSuggestions) {
      this._setBundle(sessionId, { ...current, promptSuggestions: null });
    }
    try {
      await this._post({ action: 'suggestions.clear', sessionId });
    } catch {
      // Best-effort clear on host.
    }
  }

  async sendSuggestionNow(sessionId, text) {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (!sessionId || !trimmed) return false;
    const current = this.getBundle(sessionId);
    if (current?.promptSuggestions) {
      this._setBundle(sessionId, { ...current, promptSuggestions: null });
    }
    const convService = this.conversation || (typeof this.ctx.get === 'function' ? this.ctx.get('conversation') : null);
    const binding = this.ctx.sessions?.binding?.(sessionId);
    if (convService && typeof convService.sendSession === 'function' && binding?.session) {
      const outcome = await convService.sendSession(binding.session, trimmed, [], 'queue');
      if (outcome && outcome.kind === 'success') {
        void this._post({ action: 'suggestions.clear', sessionId }).catch(() => {});
        return true;
      }
      return false;
    }
    if (binding?.session && typeof binding.session.prompt === 'function') {
      const res = await binding.session.prompt([{ type: 'text', text: trimmed }], 'queue');
      if (res && res.ok) {
        void this._post({ action: 'suggestions.clear', sessionId }).catch(() => {});
        return true;
      }
    }
    return false;
  }

  saveVisualBaseSnapshot(groupKey, snapshot) {
    if (!groupKey || !snapshot) return;
    this.visualBaseSnapshots.set(groupKey, snapshot);
    this._notify();
  }

  getVisualBaseSnapshot(groupKey) {
    if (!groupKey) return null;
    return this.visualBaseSnapshots.get(groupKey) || null;
  }

  getVisualThumb(annotationId) {
    if (!annotationId) return '';
    return this.visualThumbsByAnnotationId.get(annotationId) || '';
  }

  hasVisualImageSnapshotsForAnnotations(annotations) {
    const groups = groupVisualAnnotationsForImageExport(annotations);
    return groups.some((g) => this.visualBaseSnapshots.has(g.groupKey));
  }

  _mergeLocalVisualMeta(bundle) {
    if (!bundle || typeof bundle !== 'object') return bundle;
    const hydrateList = (list) => (Array.isArray(list) ? list.map((item) => {
      if (!item || !item.id) return item;
      const existingVisual = normalizeVisualMeta(item.anchor?.visual);
      if (existingVisual) {
        this.localVisualMetaByAnnotationId.set(item.id, existingVisual);
        return item;
      }
      const fallback = this.localVisualMetaByAnnotationId.get(item.id);
      if (!fallback) return item;
      return {
        ...item,
        anchor: {
          ...(item.anchor || {}),
          visual: fallback,
        },
      };
    }) : []);
    return {
      ...bundle,
      annotations: hydrateList(bundle.annotations),
      parentAnnotations: hydrateList(bundle.parentAnnotations),
    };
  }

  _pruneVisualCachesForResolved(resolvedItems) {
    for (const item of resolvedItems || []) {
      if (item?.id) this.visualThumbsByAnnotationId.delete(item.id);
    }
    const activeGroupKeys = new Set();
    for (const bundle of this.bundles.values()) {
      for (const ann of bundle?.annotations || []) {
        if ((ann?.status || 'open') !== 'open') continue;
        const v = normalizeVisualMeta(ann?.anchor?.visual);
        if (v?.imageGroupKey) activeGroupKeys.add(v.imageGroupKey);
      }
    }
    for (const key of [...this.visualBaseSnapshots.keys()]) {
      if (!activeGroupKeys.has(key)) {
        this.visualBaseSnapshots.delete(key);
      }
    }
  }

  async _prepareVisualImageAttachments(sessionId, pending, convService) {
    const empty = { attachmentIds: [], attachedGroupKeys: new Set() };
    if (!this.getAttachVisualImages() || !convService || typeof convService.createDrafts !== 'function') {
      return empty;
    }
    const groups = groupVisualAnnotationsForImageExport(pending);
    if (groups.length === 0) return empty;

    const files = [];
    const groupKeys = [];
    for (const group of groups) {
      const base = this.visualBaseSnapshots.get(group.groupKey);
      if (!base) continue;
      const canvas = renderAnnotatedGroupToCanvas(base, group.items);
      if (!canvas) continue;
      const safeName = (group.fileName || 'document').replace(/[^A-Za-z0-9._\u4e00-\u9fa5-]/g, '_');
      const suffix = group.page ? `-p${group.page}` : '';
      const file = await canvasToImageFile(canvas, `${safeName}${suffix}-annotated.png`);
      if (file) {
        files.push(file);
        groupKeys.push(group.groupKey);
      }
    }
    if (files.length === 0) return empty;

    try {
      const drafts = convService.createDrafts(sessionId, files, false);
      const ids = Array.isArray(drafts) ? drafts.map((d) => d?.id).filter(Boolean) : [];
      if (ids.length === 0) return empty;
      return {
        attachmentIds: ids,
        attachedGroupKeys: new Set(groupKeys.slice(0, ids.length)),
      };
    } catch {
      return empty;
    }
  }

  _setBundle(sessionId, bundle) {
    if (!sessionId) return;
    const hydrated = this._mergeLocalVisualMeta(bundle);
    if (hydrated?.settings && typeof hydrated.settings.promptSuggestionsEnabled === 'boolean') {
      this.promptSuggestionsEnabled = hydrated.settings.promptSuggestionsEnabled;
      writePromptSuggestionsPref(this.promptSuggestionsEnabled);
    }
    if (sessionId === '__global__' && Array.isArray(hydrated?.allSideChatIds)) {
      this.globalHydrated = true;
      const authoritative = new Set(hydrated.allSideChatIds.filter((id) => typeof id === 'string' && id && !this.discardedSideChatIds.has(id)));
      this.knownSideChatIds = authoritative;
      writeAllSideChatIds(this.knownSideChatIds);
    } else {
      const idsToRemember = [];
      if (Array.isArray(hydrated?.allSideChatIds)) idsToRemember.push(...hydrated.allSideChatIds);
      if (Array.isArray(hydrated?.sideChats)) {
        for (const item of hydrated.sideChats) {
          if (item?.sideSessionId) idsToRemember.push(item.sideSessionId);
        }
      }
      if (hydrated?.forkInfo?.sideSessionId) idsToRemember.push(hydrated.forkInfo.sideSessionId);
      this._rememberSideChatIds(idsToRemember);
    }
    this.bundles.set(sessionId, hydrated);
    writeLocalBundle(sessionId, hydrated);
    this._notify();
  }

  async refresh(sessionId, options = {}) {
    if (!sessionId || this.disposed) return this.getBundle(sessionId);
    if (this.loading.has(sessionId)) {
      const startedAt = this.loadingStartedAt.get(sessionId) || 0;
      if (options?.force === true || (Date.now() - startedAt) >= 30) {
        this.refreshQueued.add(sessionId);
      }
      return this.getBundle(sessionId);
    }
    this.loading.add(sessionId);
    this.loadingStartedAt.set(sessionId, Date.now());
    try {
      const res = await fetch(`.${API_PATH}?sessionId=${encodeURIComponent(sessionId)}&includeParent=1`, {
        method: 'GET',
        credentials: 'same-origin',
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.ok && json.data) {
          this.offline = false;
          this._setBundle(sessionId, json.data);
          return json.data;
        }
      } else {
        this.offline = true;
        this._notify();
      }
    } catch {
      this.offline = true;
      this._notify();
    } finally {
      this.loading.delete(sessionId);
      this.loadingStartedAt.delete(sessionId);
      if (!this.disposed && this.refreshQueued.delete(sessionId)) {
        void this.refresh(sessionId);
      }
    }
    return this.getBundle(sessionId);
  }

  async _post(payload) {
    const res = await fetch(`.${API_PATH}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.ok) {
      const msg = json?.error?.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.code = json?.error?.code || '';
      throw err;
    }
    this.offline = false;
    return json.data;
  }

  async addAnnotation({ sessionId, selectedText, comment = '', tag, anchor, visualThumbUrl = '' }) {
    const cleanComment = typeof comment === 'string' ? comment.trim() : '';
    const inputVisual = normalizeVisualMeta(anchor?.visual);
    let created;
    try {
      created = await this._post({
        action: 'annotation.add',
        sessionId,
        selectedText,
        comment: cleanComment,
        tag,
        anchor,
      });
    } catch (err) {
      const isEmptyCommentLegacyReject = !cleanComment && err && err.status === 400;
      if (!isEmptyCommentLegacyReject && err && typeof err.status === 'number' && err.status >= 400 && err.status < 500 && err.status !== 404) {
        throw err;
      }
      if (!isEmptyCommentLegacyReject) this.offline = true;
      const now = Date.now();
      created = {
        id: `ann-local-${now}-${Math.random().toString(36).slice(2, 8)}`,
        sessionId,
        selectedText,
        comment: cleanComment,
        tag: tag || 'comment',
        status: 'open',
        anchor: anchor || { exact: selectedText, prefix: '', suffix: '', sourceKind: 'chat', label: '' },
        createdAt: now,
        updatedAt: now,
      };
    }
    if (inputVisual && created?.id) {
      this.localVisualMetaByAnnotationId.set(created.id, inputVisual);
      if (!created.anchor?.visual) {
        created = {
          ...created,
          anchor: {
            ...(created.anchor || {}),
            visual: inputVisual,
          },
        };
      }
      if (visualThumbUrl) {
        this.visualThumbsByAnnotationId.set(created.id, visualThumbUrl);
      }
    }
    const current = this.getBundle(sessionId);
    this._setBundle(sessionId, {
      ...current,
      annotations: [created, ...current.annotations.filter((item) => item.id !== created.id)],
    });
    return created;
  }

  async updateAnnotation({ sessionId, id, comment, tag, status }) {
    const isLocalOnly = typeof id === 'string' && id.startsWith('ann-local-');
    let updated;
    if (isLocalOnly) {
      const current = this.getBundle(sessionId);
      const found = [...current.annotations, ...current.parentAnnotations].find((item) => item.id === id);
      if (!found) throw new Error('Annotation not found');
      updated = {
        ...found,
        ...(comment !== undefined ? { comment } : {}),
        ...(tag !== undefined ? { tag } : {}),
        ...(status !== undefined ? { status } : {}),
        updatedAt: Date.now(),
      };
    } else {
      try {
        updated = await this._post({
          action: 'annotation.update',
          id,
          comment,
          tag,
          status,
        });
      } catch (err) {
        if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 500 && err.status !== 404) {
          throw err;
        }
        this.offline = true;
        const current = this.getBundle(sessionId);
        const found = [...current.annotations, ...current.parentAnnotations].find((item) => item.id === id);
        if (!found) throw err;
        updated = {
          ...found,
          ...(comment !== undefined ? { comment } : {}),
          ...(tag !== undefined ? { tag } : {}),
          ...(status !== undefined ? { status } : {}),
          updatedAt: Date.now(),
        };
      }
    }
    this._patchAnnotationLocally(sessionId, updated);
    return updated;
  }

  async toggleAnnotationStatus({ sessionId, id }) {
    const current = this.getBundle(sessionId);
    const found = [...current.annotations, ...current.parentAnnotations].find((item) => item.id === id);
    const nextStatus = found?.status === 'resolved' ? 'open' : 'resolved';
    return this.updateAnnotation({ sessionId, id, status: nextStatus });
  }

  async deleteAnnotation({ sessionId, id }) {
    const isLocalOnly = typeof id === 'string' && id.startsWith('ann-local-');
    if (!isLocalOnly) {
      try {
        await this._post({ action: 'annotation.delete', id });
      } catch (err) {
        if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 500 && err.status !== 404) {
          throw err;
        }
        this.offline = true;
      }
    }
    const current = this.getBundle(sessionId);
    this._setBundle(sessionId, {
      ...current,
      annotations: current.annotations.filter((item) => item.id !== id),
      parentAnnotations: current.parentAnnotations.filter((item) => item.id !== id),
    });
  }

  _patchAnnotationLocally(sessionId, updated) {
    const targetSid = updated.sessionId || sessionId;
    const current = this.getBundle(targetSid);
    this._setBundle(targetSid, {
      ...current,
      annotations: current.annotations.map((item) => (item.id === updated.id ? updated : item)),
    });
    if (sessionId && sessionId !== targetSid) {
      const viewBundle = this.getBundle(sessionId);
      this._setBundle(sessionId, {
        ...viewBundle,
        parentAnnotations: viewBundle.parentAnnotations.map((item) => (item.id === updated.id ? updated : item)),
      });
    }
  }

  async linkSideChat(record) {
    let saved;
    try {
      saved = await this._post({ action: 'sidechat.link', ...record });
    } catch {
      this.offline = true;
      const now = Date.now();
      saved = { ...record, createdAt: now, updatedAt: now };
    }
    const parentBundle = this.getBundle(saved.parentSessionId);
    const mergedSideChats = [saved, ...parentBundle.sideChats.filter((item) => item.sideSessionId !== saved.sideSessionId)];
    this._setBundle(saved.parentSessionId, {
      ...parentBundle,
      sideChats: mergedSideChats,
    });
    const childBundle = this.getBundle(saved.sideSessionId);
    this._setBundle(saved.sideSessionId, {
      ...childBundle,
      forkInfo: saved,
      sideChats: mergedSideChats,
    });
    return saved;
  }

  listLiveSideChats(parentSessionId) {
    const bundle = this.getBundle(parentSessionId);
    const listSnap = this.ctx.sessions?.list?.getSnapshot?.();
    const byId = listSnap?.byId;
    if (!byId || Object.keys(byId).length === 0) return bundle.sideChats;
    return bundle.sideChats.filter((item) => {
      const summary = byId[item.sideSessionId];
      if (!summary) return false;
      if (summary.archived === true || summary.removed === true) return false;
      return true;
    });
  }

  async injectPromptIntoSession(sessionId, promptText) {
    const text = typeof promptText === 'string' ? promptText.trim() : '';
    if (!sessionId || !text) return false;
    const convService = this.conversation || (typeof this.ctx.get === 'function' ? this.ctx.get('conversation') : null);
    const inputResolver = convService?.input;
    if (!inputResolver || typeof inputResolver.requestDraftInitialization !== 'function') {
      return false;
    }

    const tryDraftInit = (binding) => {
      const result = inputResolver.requestDraftInitialization(binding, {
        prompt: text,
        whenDraftExists: 'append',
      });
      try {
        if (binding.ctx && typeof inputResolver.for === 'function') {
          inputResolver.for(binding.ctx).focus();
        }
      } catch {
        // Focus is best-effort.
      }
      return result !== 'blocked';
    };

    const existing = this.ctx.sessions.binding(sessionId);
    if (existing) {
      if (tryDraftInit(existing)) return true;
    }

    if (typeof this.ctx.sessions.using === 'function') {
      try {
        return await this.ctx.sessions.using(
          sessionId,
          { source: 'dshSide', facets: { conversation: true } },
          async (reference) => {
            const binding = await reference.ready;
            return tryDraftInit(binding);
          },
        );
      } catch {
        return false;
      }
    }
    return false;
  }

  async forkAndOpenSideChat(mainSessionId, options = {}) {
    if (!mainSessionId) throw new Error('No active session to fork');
    // Native origin:'side' forbids nesting a side chat inside another side chat; resolve its main source automatically.
    const resolvedMainId = this.resolveParentSessionId(mainSessionId) || mainSessionId;
    const inFlightKey = `${resolvedMainId}:${options.forceNew ? 'new' : 'reuse'}`;
    if (this.forkInFlight.has(inFlightKey)) {
      return this.forkInFlight.get(inFlightKey);
    }

    const work = this._doForkAndOpenSideChat(resolvedMainId, options);
    this.forkInFlight.set(inFlightKey, work);
    try {
      return await work;
    } finally {
      this.forkInFlight.delete(inFlightKey);
    }
  }

  async _forkSideSession(baseOpts) {
    // 1. Prefer Host-side native fork (DSH 0.4.0+ sessionController.forkSession -> durable origin:'side').
    if (this.supportsHostSideFork) {
      try {
        const res = await this._post({
          action: 'sidechat.fork',
          sessionId: baseOpts.sessionId,
          ...(typeof baseOpts.atSeq === 'number' ? { atSeq: baseOpts.atSeq } : {}),
        });
        if (res && typeof res.sessionId === 'string' && res.sessionId) {
          return res.sessionId;
        }
      } catch (err) {
        const code = String(err?.code || '');
        const msg = String(err?.message || err || '');
        const isUnavailable = code === 'FORK_UNAVAILABLE'
          || msg.includes('fork-unavailable')
          || msg.includes('no completed turn');
        if (isUnavailable) {
          throw err;
        }
        if (code === 'HOST_FORK_UNAVAILABLE' || code === 'UNKNOWN_ACTION' || msg.includes('Unsupported action') || err?.status === 501 || err?.status === 400) {
          this.supportsHostSideFork = false;
        }
      }
    }
    // 2. Fallback for DSH 0.3.x (client fork accepted origin:'side') and 0.2.x (plain fork + CSS hide).
    if (!this.supportsNativeSideOrigin) {
      return this.ctx.sessions.fork(baseOpts);
    }
    try {
      return await this.ctx.sessions.fork({ ...baseOpts, origin: 'side' });
    } catch (err) {
      const msg = String(err?.message || err || '');
      const isUnavailable = msg.includes('fork-unavailable') || msg.includes('no completed turn');
      if (isUnavailable) {
        throw err;
      }
      const isSourceRefused = msg.includes('cannot be the source of a side conversation');
      if (isSourceRefused) {
        // Fall back to an ordinary fork (still hidden by CSS) if the user forks from a subagent session.
        return this.ctx.sessions.fork(baseOpts);
      }
      // Older DSH releases (<0.3.0) may reject unknown `origin` field; cache fallback and retry cleanly.
      this.supportsNativeSideOrigin = false;
      return this.ctx.sessions.fork(baseOpts);
    }
  }

  async _doForkAndOpenSideChat(mainSessionId, options = {}) {
    const lang = resolveActiveLocaleCode(this.ctx);
    const listSnap = this.ctx.sessions.list.getSnapshot();
    const parentSummary = listSnap?.byId?.[mainSessionId];
    const parentBinding = this.ctx.sessions.binding(mainSessionId);
    const eventWindow = parentBinding?.eventSource?.getSnapshot?.();
    const loadedEntries = eventWindow?.entries ?? [];
    const hasUnloadedHistory = Boolean(eventWindow?.hasMore);
    const strategy = chooseForkStrategy(loadedEntries);

    let sideSessionId = null;
    let actualForkMode = strategy.mode;
    let actualForkAtSeq = strategy.atSeq ?? null;
    let inheritedEventCount = hasUnloadedHistory ? 0 : strategy.inheritedEventCount;
    let inheritedTurnCount = hasUnloadedHistory ? 0 : strategy.inheritedTurnCount;

    const createBlankFallback = () => this.ctx.sessions.create({
      ...(parentSummary?.workspaceId ? { workspaceId: parentSummary.workspaceId } : {}),
      ...(parentSummary?.cwd ? { cwd: parentSummary.cwd } : {}),
      ...(parentSummary?.agentPreset ? { agentPreset: parentSummary.agentPreset } : {}),
    });

    if (strategy.mode !== 'fresh-blank') {
      try {
        sideSessionId = await this._forkSideSession({
          sessionId: mainSessionId,
          ...(strategy.atSeq === undefined ? {} : { atSeq: strategy.atSeq }),
          increaseTitle: false,
        });
        if (strategy.summary.lastCompletedBoundary >= 0 && actualForkAtSeq === null) {
          actualForkAtSeq = strategy.summary.lastCompletedBoundary;
        }
      } catch (forkError) {
        const msg = String(forkError?.message || forkError || '');
        const isForkUnavailable = msg.includes('fork-unavailable') || msg.includes('no completed turn');
        if (isForkUnavailable && strategy.atSeq === undefined && strategy.summary.lastDurableSeq >= 0) {
          sideSessionId = await this._forkSideSession({
            sessionId: mainSessionId,
            atSeq: strategy.summary.lastDurableSeq,
            increaseTitle: false,
          });
          actualForkMode = 'open-turn';
          actualForkAtSeq = strategy.summary.lastDurableSeq;
          inheritedEventCount = strategy.summary.lastDurableSeq + 1;
        } else if (isForkUnavailable) {
          sideSessionId = await createBlankFallback();
          actualForkMode = 'fresh-blank';
          actualForkAtSeq = null;
          inheritedEventCount = 0;
          inheritedTurnCount = 0;
        } else {
          throw forkError;
        }
      }
    } else {
      try {
        sideSessionId = await this._forkSideSession({
          sessionId: mainSessionId,
          increaseTitle: false,
        });
        actualForkMode = 'completed-turn';
      } catch {
        sideSessionId = await createBlankFallback();
        actualForkMode = 'fresh-blank';
      }
    }

    const existingSideChats = this.getBundle(mainSessionId).sideChats;
    const title = buildForkTitle(parentSummary?.title, existingSideChats.length, lang);
    // Remember immediately so the left workspace sidebar hides the side chat before the next paint.
    this._rememberSideChatIds([sideSessionId]);
    this._notify();

    const record = await this.linkSideChat({
      sideSessionId,
      parentSessionId: mainSessionId,
      parentTitle: parentSummary?.title || '',
      title,
      forkAtSeq: actualForkAtSeq,
      inheritedEventCount,
      inheritedTurnCount,
      forkMode: actualForkMode,
      snippet: options.snippet || '',
      annotationId: options.annotationId || null,
      cwd: parentSummary?.cwd || '',
    });

    const address = buildSideChatAddress({
      sideSessionId,
      parentSessionId: mainSessionId,
      forkAtSeq: actualForkAtSeq,
    });
    this.ctx.sidebarRight.openResource(address, {
      kind: SIDE_CHAT_KIND,
      ...(options.replaceTab ? { replaceTab: options.replaceTab } : {}),
    });

    let injected = true;
    if (options.attachSnippet && options.attachSnippet.text) {
      await this.addAnnotation({
        sessionId: sideSessionId,
        selectedText: options.attachSnippet.text,
        comment: '',
        tag: 'comment',
        anchor: options.attachSnippet.anchor,
      });
    } else if (options.initialPrompt) {
      injected = await this.injectPromptIntoSession(sideSessionId, options.initialPrompt);
    }

    return { record, injected };
  }

  async openOrForkSideChat(mainSessionId, options = {}) {
    if (!mainSessionId) throw new Error('No active session');
    await this.refresh(mainSessionId);
    const liveSideChats = this.listLiveSideChats(mainSessionId);
    const preferred = options.preferredSideSessionId
      ? liveSideChats.find((item) => item.sideSessionId === options.preferredSideSessionId)
      : liveSideChats[0];

    if (preferred && !options.forceNew) {
      const address = buildSideChatAddress({
        sideSessionId: preferred.sideSessionId,
        parentSessionId: mainSessionId,
        forkAtSeq: preferred.forkAtSeq,
      });
      this.ctx.sidebarRight.openResource(address, { kind: SIDE_CHAT_KIND });
      let injected = true;
      if (options.attachSnippet && options.attachSnippet.text) {
        await this.addAnnotation({
          sessionId: preferred.sideSessionId,
          selectedText: options.attachSnippet.text,
          comment: '',
          tag: 'comment',
          anchor: options.attachSnippet.anchor,
        });
      } else if (options.initialPrompt) {
        injected = await this.injectPromptIntoSession(preferred.sideSessionId, options.initialPrompt);
      }
      return { record: preferred, injected };
    }
    return this.forkAndOpenSideChat(mainSessionId, options);
  }

  getPendingComposerAnnotations(sessionId) {
    if (!sessionId) return [];
    const bundle = this.getBundle(sessionId);
    return (bundle.annotations || [])
      .filter((item) => item && (item.status || 'open') === 'open')
      .slice()
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  async clearPendingComposerAnnotations(sessionId) {
    const pending = this.getPendingComposerAnnotations(sessionId);
    await Promise.all(
      pending.map((item) => this.updateAnnotation({ sessionId, id: item.id, status: 'resolved' }).catch(() => null)),
    );
  }

  async sendPendingAnnotationsNow(sessionId) {
    const pending = this.getPendingComposerAnnotations(sessionId);
    if (!sessionId || pending.length === 0) return false;
    const lang = resolveActiveLocaleCode(this.ctx);
    const convService = this.conversation || (typeof this.ctx.get === 'function' ? this.ctx.get('conversation') : null);
    const binding = this.ctx.sessions?.binding?.(sessionId);
    if (convService && typeof convService.sendSession === 'function' && binding?.session) {
      const prepared = await this._prepareVisualImageAttachments(sessionId, pending, convService);
      const payload = formatAttachedAnnotationsForSend(pending, '', {
        locale: lang,
        attachedImageGroups: prepared.attachedGroupKeys,
      });
      const orig = convService.__dshSideOriginalSendSession || convService.sendSession.bind(convService);
      const outcome = await orig(binding.session, payload, prepared.attachmentIds, 'queue');
      if (outcome && outcome.kind === 'success') {
        await Promise.all(
          pending.map((item) => this.updateAnnotation({ sessionId, id: item.id, status: 'resolved' }).catch(() => null)),
        );
        this._pruneVisualCachesForResolved(pending);
        return true;
      }
      if (typeof convService.releaseDraftAttachment === 'function') {
        for (const id of prepared.attachmentIds) convService.releaseDraftAttachment(id);
      }
      return false;
    }
    const payload = formatAttachedAnnotationsForSend(pending, '', { locale: lang });
    if (binding?.session && typeof binding.session.prompt === 'function') {
      const res = await binding.session.prompt([{ type: 'text', text: payload }], 'queue');
      if (res && res.ok) {
        await Promise.all(
          pending.map((item) => this.updateAnnotation({ sessionId, id: item.id, status: 'resolved' }).catch(() => null)),
        );
        this._pruneVisualCachesForResolved(pending);
        return true;
      }
    }
    return false;
  }

  installSendInterceptor(conversationService) {
    if (!conversationService || typeof conversationService.sendSession !== 'function') {
      return () => {};
    }
    const original = conversationService.__dshSideOriginalSendSession
      || conversationService.sendSession.bind(conversationService);
    const controller = this;
    const wrapped = async function wrappedSendSession(session, text, attachmentIds, mode, signal, accept) {
      const sid = session?.sessionId;
      const pending = sid ? controller.getPendingComposerAnnotations(sid) : [];
      const alreadyAttached = typeof text === 'string' && text.includes('<!-- dsh-side-notes:start -->');
      if (pending.length === 0 || alreadyAttached) {
        return original(session, text, attachmentIds, mode, signal, accept);
      }
      const lang = resolveActiveLocaleCode(controller.ctx);
      const prepared = await controller._prepareVisualImageAttachments(sid, pending, conversationService);
      const enrichedText = formatAttachedAnnotationsForSend(pending, text, {
        locale: lang,
        attachedImageGroups: prepared.attachedGroupKeys,
      });
      const mergedAttachmentIds = [
        ...(Array.isArray(attachmentIds) ? attachmentIds : []),
        ...prepared.attachmentIds,
      ];
      let markedSent = false;
      const markSentOnce = () => {
        if (markedSent) return;
        markedSent = true;
        void Promise.all(
          pending.map((item) => controller.updateAnnotation({ sessionId: sid, id: item.id, status: 'resolved' }).catch(() => null)),
        ).finally(() => {
          controller._pruneVisualCachesForResolved(pending);
        });
      };
      const wrappedAccept = () => {
        markSentOnce();
        accept?.();
      };
      try {
        const outcome = await original(session, enrichedText, mergedAttachmentIds, mode, signal, wrappedAccept);
        if (outcome && outcome.kind === 'success') {
          markSentOnce();
        } else if (typeof conversationService.releaseDraftAttachment === 'function') {
          for (const id of prepared.attachmentIds) conversationService.releaseDraftAttachment(id);
        }
        return outcome;
      } catch (err) {
        if (typeof conversationService.releaseDraftAttachment === 'function') {
          for (const id of prepared.attachmentIds) conversationService.releaseDraftAttachment(id);
        }
        throw err;
      }
    };
    conversationService.__dshSideOriginalSendSession = original;
    conversationService.sendSession = wrapped;
    return () => {
      if (conversationService.sendSession === wrapped) {
        conversationService.sendSession = original;
      }
      if (conversationService.__dshSideOriginalSendSession === original && conversationService.sendSession === original) {
        delete conversationService.__dshSideOriginalSendSession;
      }
    };
  }

  getHiddenTurns(sessionId) {
    if (!sessionId) return [];
    const bundle = this.getBundle(sessionId);
    return Array.isArray(bundle.hiddenTurns) ? bundle.hiddenTurns : [];
  }

  async inspectRewindChanges(sessionId, { targetSeq, targetTurn } = {}) {
    const empty = { hasChanges: false, totalFiles: 0, totalCommands: 0, files: [], commands: [] };
    if (!sessionId) return empty;
    try {
      const result = await this._post({
        action: 'session.rewindInspect',
        sessionId,
        ...(typeof targetSeq === 'number' ? { targetSeq } : {}),
        ...(typeof targetTurn === 'number' ? { targetTurn } : {}),
      });
      if (!result || typeof result !== 'object') return empty;
      return {
        hasChanges: Boolean(result.hasChanges),
        totalFiles: Number(result.totalFiles || 0),
        totalCommands: Number(result.totalCommands || 0),
        files: Array.isArray(result.files) ? result.files : [],
        commands: Array.isArray(result.commands) ? result.commands : [],
      };
    } catch {
      return empty;
    }
  }

  async _fetchSessionFileBlob(sessionId, attachment) {
    const attachmentId = attachment?.attachmentId;
    if (!attachmentId) {
      throw new Error('File attachment metadata is incomplete');
    }
    const res = await fetch(
      `.${API_PATH}?action=attachment.readFile&sessionId=${encodeURIComponent(sessionId)}&attachmentId=${encodeURIComponent(attachmentId)}`,
      { method: 'GET', credentials: 'same-origin' },
    );
    if (!res.ok) {
      let msg = `Failed to read file attachment (HTTP ${res.status})`;
      try {
        const json = await res.json();
        if (json?.error?.message) msg = json.error.message;
      } catch { /* ignore */ }
      throw new Error(msg);
    }
    if (typeof res.blob === 'function') {
      return res.blob();
    }
    const buf = await res.arrayBuffer();
    return new Blob([buf], { type: 'application/octet-stream' });
  }

  async _prepareEditedAttachmentParts(sessionId, session, items) {
    const uploader = this.fileUpload
      || (typeof this.ctx.get === 'function' ? this.ctx.get('fileUpload') : this.ctx.fileUpload);
    const snap = typeof session.getSnapshot === 'function' ? session.getSnapshot() : null;
    const isSubagent = Boolean(snap?.subagent);
    const canUploadImage = !isSubagent
      && Boolean(uploader && typeof uploader.uploadImage === 'function')
      && typeof Blob === 'function';
    const canUploadFile = !isSubagent
      && Boolean(uploader && typeof uploader.upload === 'function');

    const parts = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const kind = item.kind === 'file' ? 'file' : 'image';
      const source = item.source === 'new' ? 'new' : 'existing';

      if (kind === 'image' && source === 'existing') {
        const attachment = item.attachment || item;
        if (typeof session.readAttachment !== 'function') {
          throw new Error('Session attachment reader unavailable');
        }
        const readRes = await session.readAttachment(attachment);
        if (!readRes?.ok || !readRes.value?.data) {
          throw new Error(readRes?.error?.message || 'Failed to read image attachment');
        }
        const bytes = readRes.value.data;
        const resolved = readRes.value.attachment || attachment;
        const mediaType = resolved.mediaType || attachment.mediaType;
        const rawName = attachment.name ?? resolved.name;
        const name = typeof rawName === 'string' && rawName !== '' ? rawName : undefined;
        if (canUploadImage) {
          const blob = new Blob([bytes], { type: mediaType });
          const uploadRes = await uploader.uploadImage(sessionId, blob, mediaType, name);
          if (!uploadRes?.ok || !uploadRes.value?.receiptId) {
            throw new Error(uploadRes?.error?.message || 'Failed to upload image attachment');
          }
          parts.push({ type: 'file', receiptId: uploadRes.value.receiptId });
        } else {
          parts.push({
            type: 'image',
            mediaType,
            data: uint8ArrayToBase64(bytes),
            ...(name ? { name } : {}),
          });
        }
        continue;
      }

      if (kind === 'image' && source === 'new') {
        const file = item.file;
        if (!file) throw new Error('Image file is unavailable');
        const rawName = item.name ?? file.name;
        const name = typeof rawName === 'string' && rawName !== '' ? rawName : undefined;
        const mediaType = resolveImageMediaTypeFromFile(item.mediaType || file.type, name);
        if (!mediaType) {
          if (canUploadFile) {
            const uploadRes = await uploader.upload(sessionId, file, name);
            if (!uploadRes?.ok || !uploadRes.value?.receiptId) {
              throw new Error(uploadRes?.error?.message || 'Failed to upload file attachment');
            }
            parts.push({ type: 'file', receiptId: uploadRes.value.receiptId });
            continue;
          }
          throw new Error(`Unsupported image media type: ${file.type || name || '(unknown)'}`);
        }
        if (canUploadImage) {
          const uploadRes = await uploader.uploadImage(sessionId, file, mediaType, name);
          if (!uploadRes?.ok || !uploadRes.value?.receiptId) {
            throw new Error(uploadRes?.error?.message || 'Failed to upload image attachment');
          }
          parts.push({ type: 'file', receiptId: uploadRes.value.receiptId });
        } else {
          const bytes = await readBlobAsUint8Array(file);
          parts.push({
            type: 'image',
            mediaType,
            data: uint8ArrayToBase64(bytes),
            ...(name ? { name } : {}),
          });
        }
        continue;
      }

      if (kind === 'file' && source === 'existing') {
        const attachment = item.attachment || item;
        if (!canUploadFile) {
          throw new Error('File attachments are unavailable for this session');
        }
        const blob = await this._fetchSessionFileBlob(sessionId, attachment);
        const name = typeof attachment.name === 'string' && attachment.name !== '' ? attachment.name : undefined;
        const uploadRes = await uploader.upload(sessionId, blob, name);
        if (!uploadRes?.ok || !uploadRes.value?.receiptId) {
          throw new Error(uploadRes?.error?.message || 'Failed to upload file attachment');
        }
        parts.push({ type: 'file', receiptId: uploadRes.value.receiptId });
        continue;
      }

      if (kind === 'file' && source === 'new') {
        const file = item.file;
        if (!file) throw new Error('File attachment is unavailable');
        if (!canUploadFile) {
          throw new Error('File attachments are unavailable for this session');
        }
        const rawName = item.name ?? file.name;
        const name = typeof rawName === 'string' && rawName !== '' ? rawName : undefined;
        const uploadRes = await uploader.upload(sessionId, file, name);
        if (!uploadRes?.ok || !uploadRes.value?.receiptId) {
          throw new Error(uploadRes?.error?.message || 'Failed to upload file attachment');
        }
        parts.push({ type: 'file', receiptId: uploadRes.value.receiptId });
      }
    }
    return parts;
  }

  async rewindAndResend(sessionId, { targetSeq, targetTurn, newText, notifyLlm, keptImages = [], attachments = null }) {
    const trimmed = typeof newText === 'string' ? newText.trim() : '';
    const normalizedAttachments = Array.isArray(attachments)
      ? attachments.filter((item) => item && typeof item === 'object')
      : (Array.isArray(keptImages)
        ? keptImages
          .filter((item) => item && typeof item === 'object')
          .map((attachment) => ({ kind: 'image', source: 'existing', attachment }))
        : []);
    if (!sessionId || (!trimmed && normalizedAttachments.length === 0)) {
      throw new Error('Message content must not be empty');
    }

    const binding = this.ctx.sessions?.binding?.(sessionId);
    let attachmentParts = [];
    if (normalizedAttachments.length > 0) {
      if (!binding?.session || typeof binding.session.prompt !== 'function') {
        throw new Error('Session binding unavailable');
      }
      // Read/stage all kept & newly inserted attachments BEFORE rewinding so a failure never drops the original turn.
      attachmentParts = await this._prepareEditedAttachmentParts(sessionId, binding.session, normalizedAttachments);
    }

    let result;
    try {
      result = await this._post({
        action: 'session.rewind',
        sessionId,
        ...(typeof targetSeq === 'number' ? { targetSeq } : {}),
        ...(typeof targetTurn === 'number' ? { targetTurn } : {}),
        ...(typeof notifyLlm === 'boolean' ? { notifyLlm } : {}),
      });
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (msg.includes('Unsupported action') || msg.includes('UNKNOWN_ACTION')) {
        const restartErr = new Error('RESTART_REQUIRED');
        restartErr.code = 'RESTART_REQUIRED';
        throw restartErr;
      }
      throw err;
    }

    const current = this.getBundle(sessionId);
    const mergedHidden = Array.isArray(result?.hiddenTurns)
      ? result.hiddenTurns
      : [...new Set([...(current.hiddenTurns || []), ...(typeof targetTurn === 'number' ? [targetTurn] : [])])];
    this._setBundle(sessionId, {
      ...current,
      hiddenTurns: mergedHidden,
      promptSuggestions: null,
    });

    const activeBinding = this.ctx.sessions?.binding?.(sessionId) || binding;
    if (attachmentParts.length > 0) {
      if (activeBinding?.session && typeof activeBinding.session.prompt === 'function') {
        const promptContent = [
          ...attachmentParts,
          ...(trimmed ? [{ type: 'text', text: trimmed }] : []),
        ];
        const promptRes = await activeBinding.session.prompt(promptContent, 'queue');
        if (!promptRes?.ok) {
          throw new Error(promptRes?.error?.message || 'Failed to send edited message');
        }
        return result;
      }
      throw new Error('Session binding unavailable');
    }

    const convService = this.conversation || (typeof this.ctx.get === 'function' ? this.ctx.get('conversation') : null);
    if (convService && typeof convService.sendSession === 'function' && activeBinding?.session) {
      const orig = convService.__dshSideOriginalSendSession || convService.sendSession.bind(convService);
      const outcome = await orig(activeBinding.session, trimmed, [], 'queue');
      if (outcome && outcome.kind === 'error') {
        throw new Error('Failed to send edited message');
      }
      return result;
    }
    if (activeBinding?.session && typeof activeBinding.session.prompt === 'function') {
      const promptRes = await activeBinding.session.prompt([{ type: 'text', text: trimmed }], 'queue');
      if (!promptRes?.ok) {
        throw new Error(promptRes?.error?.message || 'Failed to send edited message');
      }
      return result;
    }
    throw new Error('Session binding unavailable');
  }

  openAnnotationsTab() {
    this.ctx.sidebarRight.openTab(ANNOTATIONS_KIND);
  }

  dispose() {
    this.disposed = true;
    this.refreshQueued.clear();
    this.listeners.clear();
  }
}
