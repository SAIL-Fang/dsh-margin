import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_ANCHOR_CONTEXT,
  MAX_ANNOTATIONS_PER_SESSION,
  MAX_COMMENT_TEXT,
  MAX_SELECTED_TEXT,
  isValidStatus,
  isValidTag,
  sanitizeString,
} from '../shared/constants.js';
import { normalizeVisualMeta } from '../shared/visual-annotation.js';

export class SideStoreError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'SideStoreError';
    this.code = code;
    this.status = status;
  }
}

export function resolveDefaultStoragePath() {
  const base = process.env.DSH_HOME && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh');
  return path.join(base, 'dsh-side-store.json');
}

function normalizeAnchor(rawAnchor, selectedText) {
  const src = rawAnchor && typeof rawAnchor === 'object' ? rawAnchor : {};
  const visual = normalizeVisualMeta(src.visual);
  const anchor = {
    exact: sanitizeString(typeof src.exact === 'string' && src.exact ? src.exact : selectedText, MAX_SELECTED_TEXT),
    prefix: typeof src.prefix === 'string' ? src.prefix.slice(-MAX_ANCHOR_CONTEXT) : '',
    suffix: typeof src.suffix === 'string' ? src.suffix.slice(0, MAX_ANCHOR_CONTEXT) : '',
    sourceKind: typeof src.sourceKind === 'string' && src.sourceKind.trim() ? src.sourceKind.trim().slice(0, 40) : 'chat',
    label: typeof src.label === 'string' ? src.label.trim().slice(0, 120) : '',
  };
  if (visual) {
    anchor.visual = visual;
  }
  return anchor;
}

function emptyState() {
  return {
    version: 1,
    annotations: {},
    sideChats: {},
    hiddenTurns: {},
    promptSuggestions: {},
    settings: { promptSuggestionsEnabled: true },
  };
}

export class SideStore {
  constructor(options = {}) {
    this.storagePath = typeof options.storagePath === 'string' && options.storagePath.trim()
      ? path.resolve(options.storagePath.trim())
      : resolveDefaultStoragePath();
    this.state = emptyState();
    this._loaded = false;
    this._loadPromise = null;
    this._writeChain = Promise.resolve();
  }

  async ensureLoaded() {
    if (this._loaded) return;
    if (!this._loadPromise) {
      this._loadPromise = this._loadFromDisk();
    }
    await this._loadPromise;
  }

  async _loadFromDisk() {
    try {
      const raw = await readFile(this.storagePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const annotations = parsed.annotations && typeof parsed.annotations === 'object' && !Array.isArray(parsed.annotations)
          ? parsed.annotations
          : {};
        const sideChats = parsed.sideChats && typeof parsed.sideChats === 'object' && !Array.isArray(parsed.sideChats)
          ? parsed.sideChats
          : {};
        const hiddenTurns = parsed.hiddenTurns && typeof parsed.hiddenTurns === 'object' && !Array.isArray(parsed.hiddenTurns)
          ? parsed.hiddenTurns
          : {};
        const promptSuggestions = parsed.promptSuggestions && typeof parsed.promptSuggestions === 'object' && !Array.isArray(parsed.promptSuggestions)
          ? parsed.promptSuggestions
          : {};
        const rawSettings = parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)
          ? parsed.settings
          : {};
        this.state = {
          version: 1,
          annotations: { ...annotations },
          sideChats: { ...sideChats },
          hiddenTurns: { ...hiddenTurns },
          promptSuggestions: { ...promptSuggestions },
          settings: {
            promptSuggestionsEnabled: rawSettings.promptSuggestionsEnabled !== false,
          },
        };
      }
    } catch (error) {
      if (!error || error.code !== 'ENOENT') {
        // Corrupted or unreadable file falls back to clean in-memory state instead of crashing Host boot.
        this.state = emptyState();
      }
    } finally {
      this._loaded = true;
    }
  }

  _persist() {
    const snapshot = JSON.stringify(this.state, null, 2);
    const dir = path.dirname(this.storagePath);
    const tmpPath = `${this.storagePath}.${process.pid}.${randomUUID()}.tmp`;
    const run = async () => {
      await mkdir(dir, { recursive: true });
      await writeFile(tmpPath, snapshot, 'utf8');
      await rename(tmpPath, this.storagePath);
    };
    this._writeChain = this._writeChain.then(run, run);
    return this._writeChain;
  }

  async flush() {
    await this._writeChain;
  }

  isKnownSideChatSync(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return false;
    return Boolean(this.state.sideChats && Object.prototype.hasOwnProperty.call(this.state.sideChats, sessionId));
  }

  isPromptSuggestionsEnabledSync() {
    return this.state.settings?.promptSuggestionsEnabled !== false;
  }

  getSettingsSync() {
    return {
      promptSuggestionsEnabled: this.isPromptSuggestionsEnabledSync(),
    };
  }

  async updateSettings(patch = {}) {
    await this.ensureLoaded();
    if (!this.state.settings || typeof this.state.settings !== 'object') {
      this.state.settings = { promptSuggestionsEnabled: true };
    }
    if (typeof patch.promptSuggestionsEnabled === 'boolean') {
      this.state.settings.promptSuggestionsEnabled = patch.promptSuggestionsEnabled;
    }
    await this._persist();
    return this.getSettingsSync();
  }

  getPromptSuggestionsSync(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) return null;
    const entry = this.state.promptSuggestions?.[sessionId];
    if (!entry || !Array.isArray(entry.options) || entry.options.length === 0) return null;
    return {
      options: [...entry.options],
      sourceKey: typeof entry.sourceKey === 'string' ? entry.sourceKey : '',
      updatedAt: Number(entry.updatedAt || 0),
    };
  }

  async setPromptSuggestions(sessionId, options, sourceKey = '') {
    await this.ensureLoaded();
    const sid = sanitizeString(sessionId, 200);
    if (!sid) return null;
    const cleaned = (Array.isArray(options) ? options : [])
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .slice(0, 5);
    if (!this.state.promptSuggestions) this.state.promptSuggestions = {};
    if (cleaned.length === 0) {
      if (Object.prototype.hasOwnProperty.call(this.state.promptSuggestions, sid)) {
        delete this.state.promptSuggestions[sid];
        await this._persist();
      }
      return null;
    }
    const record = {
      options: cleaned,
      sourceKey: typeof sourceKey === 'string' && sourceKey ? sourceKey : `sug-${Date.now()}`,
      updatedAt: Date.now(),
    };
    this.state.promptSuggestions[sid] = record;
    await this._persist();
    return record;
  }

  async clearPromptSuggestions(sessionId) {
    return this.setPromptSuggestions(sessionId, []);
  }

  async getSessionBundle(sessionId, options = {}) {
    await this.ensureLoaded();
    const sid = sanitizeString(sessionId, 200);
    if (!sid) {
      throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);
    }
    const includeParent = options.includeParent !== false;
    const forkInfo = this.state.sideChats[sid] || null;
    const annotations = this._listAnnotationsSync(sid);
    const parentAnnotations = includeParent && forkInfo && forkInfo.parentSessionId
      ? this._listAnnotationsSync(forkInfo.parentSessionId)
      : [];
    const ownerSessionId = forkInfo && forkInfo.parentSessionId ? forkInfo.parentSessionId : sid;
    const sideChats = this._listSideChatsSync(ownerSessionId);
    const hiddenTurns = Array.isArray(this.state.hiddenTurns?.[sid]) ? [...this.state.hiddenTurns[sid]] : [];
    const allSideChatIds = Object.keys(this.state.sideChats || {});
    const promptSuggestions = this.getPromptSuggestionsSync(sid);
    const settings = this.getSettingsSync();
    return {
      sessionId: sid,
      annotations,
      parentAnnotations,
      sideChats,
      forkInfo,
      hiddenTurns,
      allSideChatIds,
      promptSuggestions,
      settings,
    };
  }

  async recordHiddenTurns(sessionId, turns) {
    await this.ensureLoaded();
    const sid = sanitizeString(sessionId, 200);
    if (!sid) throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);
    const prev = Array.isArray(this.state.hiddenTurns?.[sid]) ? this.state.hiddenTurns[sid] : [];
    const merged = new Set(prev);
    for (const t of Array.isArray(turns) ? turns : []) {
      if (typeof t === 'number' && Number.isSafeInteger(t) && t > 0) merged.add(t);
    }
    const sorted = [...merged].sort((a, b) => a - b);
    if (!this.state.hiddenTurns) this.state.hiddenTurns = {};
    this.state.hiddenTurns[sid] = sorted;
    await this._persist();
    return sorted;
  }

  _listAnnotationsSync(sessionId) {
    return Object.values(this.state.annotations)
      .filter((item) => item && item.sessionId === sessionId)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  _listSideChatsSync(parentSessionId) {
    return Object.values(this.state.sideChats)
      .filter((item) => item && item.parentSessionId === parentSessionId)
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  }

  async listAnnotations(sessionId, options = {}) {
    await this.ensureLoaded();
    const sid = sanitizeString(sessionId, 200);
    if (!sid) throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);
    let items = this._listAnnotationsSync(sid);
    if (options.status && isValidStatus(options.status)) {
      items = items.filter((item) => item.status === options.status);
    }
    if (options.tag && isValidTag(options.tag)) {
      items = items.filter((item) => item.tag === options.tag);
    }
    return items;
  }

  async addAnnotation(input) {
    await this.ensureLoaded();
    const payload = input && typeof input === 'object' ? input : {};
    const sessionId = sanitizeString(payload.sessionId, 200);
    if (!sessionId) throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);

    const selectedText = sanitizeString(payload.selectedText, MAX_SELECTED_TEXT);
    if (!selectedText) throw new SideStoreError('INVALID_SELECTED_TEXT', 'selectedText must be non-empty', 400);

    const comment = sanitizeString(payload.comment, MAX_COMMENT_TEXT);

    const existingCount = this._listAnnotationsSync(sessionId).length;
    if (existingCount >= MAX_ANNOTATIONS_PER_SESSION) {
      throw new SideStoreError(
        'ANNOTATION_LIMIT_REACHED',
        `Session has reached the maximum of ${MAX_ANNOTATIONS_PER_SESSION} annotations`,
        400,
      );
    }

    const tag = isValidTag(payload.tag) ? payload.tag : 'comment';
    const now = Date.now();
    const record = {
      id: `ann-${randomUUID()}`,
      sessionId,
      selectedText,
      comment,
      tag,
      status: 'open',
      anchor: normalizeAnchor(payload.anchor, selectedText),
      createdAt: now,
      updatedAt: now,
    };

    this.state.annotations[record.id] = record;
    await this._persist();
    return record;
  }

  async updateAnnotation(input) {
    await this.ensureLoaded();
    const payload = input && typeof input === 'object' ? input : {};
    const id = sanitizeString(payload.id, 200);
    if (!id) throw new SideStoreError('INVALID_ID', 'annotation id is required', 400);
    const existing = this.state.annotations[id];
    if (!existing) throw new SideStoreError('NOT_FOUND', `Annotation "${id}" not found`, 404);

    let nextComment = existing.comment;
    if (payload.comment !== undefined) {
      nextComment = sanitizeString(payload.comment, MAX_COMMENT_TEXT);
      if (!nextComment) throw new SideStoreError('INVALID_COMMENT', 'comment must be non-empty', 400);
    }

    let nextTag = existing.tag;
    if (payload.tag !== undefined) {
      if (!isValidTag(payload.tag)) throw new SideStoreError('INVALID_TAG', `Invalid tag "${String(payload.tag)}"`, 400);
      nextTag = payload.tag;
    }

    let nextStatus = existing.status;
    if (payload.status !== undefined) {
      if (!isValidStatus(payload.status)) {
        throw new SideStoreError('INVALID_STATUS', `Invalid status "${String(payload.status)}"`, 400);
      }
      nextStatus = payload.status;
    }

    const updated = {
      ...existing,
      comment: nextComment,
      tag: nextTag,
      status: nextStatus,
      updatedAt: Date.now(),
    };
    this.state.annotations[id] = updated;
    await this._persist();
    return updated;
  }

  async toggleAnnotationStatus(id) {
    await this.ensureLoaded();
    const cleanId = sanitizeString(id, 200);
    const existing = this.state.annotations[cleanId];
    if (!existing) throw new SideStoreError('NOT_FOUND', `Annotation "${cleanId}" not found`, 404);
    const nextStatus = existing.status === 'resolved' ? 'open' : 'resolved';
    return this.updateAnnotation({ id: cleanId, status: nextStatus });
  }

  async deleteAnnotation(id) {
    await this.ensureLoaded();
    const cleanId = sanitizeString(id, 200);
    if (!cleanId) throw new SideStoreError('INVALID_ID', 'annotation id is required', 400);
    const existing = this.state.annotations[cleanId];
    if (!existing) throw new SideStoreError('NOT_FOUND', `Annotation "${cleanId}" not found`, 404);
    delete this.state.annotations[cleanId];
    await this._persist();
    return { deleted: true, id: cleanId, sessionId: existing.sessionId };
  }

  async linkSideChat(input) {
    await this.ensureLoaded();
    const payload = input && typeof input === 'object' ? input : {};
    const sideSessionId = sanitizeString(payload.sideSessionId, 200);
    const parentSessionId = sanitizeString(payload.parentSessionId, 200);
    if (!sideSessionId) throw new SideStoreError('INVALID_SESSION_ID', 'sideSessionId is required', 400);
    if (!parentSessionId) throw new SideStoreError('INVALID_PARENT_SESSION_ID', 'parentSessionId is required', 400);

    const existing = this.state.sideChats[sideSessionId];
    const now = Date.now();
    const forkAtSeq = typeof payload.forkAtSeq === 'number' && Number.isSafeInteger(payload.forkAtSeq) && payload.forkAtSeq >= 0
      ? payload.forkAtSeq
      : (existing?.forkAtSeq ?? null);
    const inheritedEventCount = typeof payload.inheritedEventCount === 'number' && Number.isFinite(payload.inheritedEventCount) && payload.inheritedEventCount >= 0
      ? Math.floor(payload.inheritedEventCount)
      : (existing?.inheritedEventCount ?? 0);
    const inheritedTurnCount = typeof payload.inheritedTurnCount === 'number' && Number.isFinite(payload.inheritedTurnCount) && payload.inheritedTurnCount >= 0
      ? Math.floor(payload.inheritedTurnCount)
      : (existing?.inheritedTurnCount ?? 0);
    const forkMode = ['completed-turn', 'open-turn', 'fresh-blank'].includes(payload.forkMode)
      ? payload.forkMode
      : (existing?.forkMode ?? 'completed-turn');

    const record = {
      sideSessionId,
      parentSessionId,
      parentTitle: sanitizeString(payload.parentTitle ?? existing?.parentTitle ?? '', 200),
      title: sanitizeString(payload.title ?? existing?.title ?? '', 200),
      forkAtSeq,
      inheritedEventCount,
      inheritedTurnCount,
      forkMode,
      snippet: sanitizeString(payload.snippet ?? existing?.snippet ?? '', 1200),
      annotationId: sanitizeString(payload.annotationId ?? existing?.annotationId ?? '', 200) || null,
      cwd: sanitizeString(payload.cwd ?? existing?.cwd ?? '', 500),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };

    this.state.sideChats[sideSessionId] = record;
    await this._persist();
    return record;
  }

  async unlinkSideChat(sideSessionId) {
    await this.ensureLoaded();
    const sid = sanitizeString(sideSessionId, 200);
    if (!sid) throw new SideStoreError('INVALID_SESSION_ID', 'sideSessionId is required', 400);
    const existing = this.state.sideChats[sid];
    if (!existing) throw new SideStoreError('NOT_FOUND', `Side chat "${sid}" not found`, 404);
    delete this.state.sideChats[sid];
    await this._persist();
    return { unlinked: true, sideSessionId: sid, parentSessionId: existing.parentSessionId };
  }

  async listSideChats(parentSessionId) {
    await this.ensureLoaded();
    const pid = sanitizeString(parentSessionId, 200);
    if (!pid) throw new SideStoreError('INVALID_PARENT_SESSION_ID', 'parentSessionId is required', 400);
    return this._listSideChatsSync(pid);
  }

  async listAllSideChats() {
    await this.ensureLoaded();
    return Object.values(this.state.sideChats || {}).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async removeSideChat(sideSessionId) {
    await this.ensureLoaded();
    const sid = sanitizeString(sideSessionId, 200);
    if (!sid) return { removed: false, sideSessionId: '' };
    const existed = Object.prototype.hasOwnProperty.call(this.state.sideChats || {}, sid);
    if (existed) {
      delete this.state.sideChats[sid];
    }
    let removedAnnotations = 0;
    for (const [annId, ann] of Object.entries(this.state.annotations || {})) {
      if (ann && ann.sessionId === sid) {
        delete this.state.annotations[annId];
        removedAnnotations += 1;
      }
    }
    if (this.state.hiddenTurns && Object.prototype.hasOwnProperty.call(this.state.hiddenTurns, sid)) {
      delete this.state.hiddenTurns[sid];
    }
    let removedSuggestions = false;
    if (this.state.promptSuggestions && Object.prototype.hasOwnProperty.call(this.state.promptSuggestions, sid)) {
      delete this.state.promptSuggestions[sid];
      removedSuggestions = true;
    }
    if (existed || removedAnnotations > 0 || removedSuggestions) {
      await this._persist();
    }
    return { removed: existed, sideSessionId: sid, removedAnnotations };
  }

  async getForkContext(sideSessionId) {
    await this.ensureLoaded();
    const sid = sanitizeString(sideSessionId, 200);
    if (!sid) throw new SideStoreError('INVALID_SESSION_ID', 'sideSessionId is required', 400);
    return this.state.sideChats[sid] || null;
  }
}
