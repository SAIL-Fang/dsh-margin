import { resolveActiveLocaleCode, uint8ArrayToBase64 } from './api-client.js';

export const MAX_EDIT_SESSION_REFERENCES = 3;
export const MAX_EDIT_PLUGIN_REFERENCES = 8;
export const SESSION_DRAG_MIME = 'application/x-dsh-session';

const EDIT_REF_SESSION_SCHEME = 'dsh-session:';
const EDIT_REF_PLUGIN_SCHEME = 'dsh-plugin:';
const EDIT_REF_PLUGIN_PACKAGE = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/u;
const EDIT_REF_WIRE_PATTERN = /@\[((?:\\.|[^\\\]])*)\]\(((?:dsh-session|dsh-plugin):[^\s)]+)\)/gu;
const CLOSED_EDIT_REFERENCES = {
  status: 'closed',
  trigger: '@',
  filter: 'all',
  query: '',
  quoted: false,
  items: [],
  allItems: [],
  counts: { all: 0, sessions: 0, files: 0, plugins: 0 },
  index: 0,
  loading: false,
};

function editRefUnescapeLabel(raw) {
  return String(raw || '').replace(/\\(.)/gu, '$1');
}

function editRefCleanLabel(raw, fallback) {
  const cleaned = String(raw ?? fallback ?? '').replace(/[\r\n]+/g, ' ').trim();
  return cleaned || String(fallback || '');
}

function editRefKindOf(ref) {
  if (!ref || typeof ref !== 'object') return 'session';
  if (ref.kind === 'plugin' || (typeof ref.packageName === 'string' && ref.packageName && !ref.sessionId)) {
    return 'plugin';
  }
  return 'session';
}

function editRefIdOf(ref) {
  if (!ref || typeof ref !== 'object') return '';
  if (editRefKindOf(ref) === 'plugin') return String(ref.packageName || ref.id || '');
  return String(ref.sessionId || ref.id || '');
}

function editRefKeyOf(ref) {
  const kind = editRefKindOf(ref);
  const id = editRefIdOf(ref);
  return id ? `${kind}:${id}` : '';
}

export function isPluginPackageName(value) {
  return typeof value === 'string' && EDIT_REF_PLUGIN_PACKAGE.test(value);
}

export function encodeSessionReferenceUri(sessionId) {
  const id = String(sessionId ?? '');
  const bytes = new TextEncoder().encode(JSON.stringify(id));
  const payload = uint8ArrayToBase64(bytes)
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
  return `${EDIT_REF_SESSION_SCHEME}${payload}`;
}

export function decodeSessionReferenceUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith(EDIT_REF_SESSION_SCHEME)) return null;
  const payload = uri.slice(EDIT_REF_SESSION_SCHEME.length);
  if (!/^[A-Za-z0-9_-]+$/.test(payload)) return null;
  try {
    const padded = payload.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (payload.length % 4)) % 4);
    let bytes;
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      bytes = Buffer.from(padded, 'base64');
    } else if (typeof atob === 'function') {
      const bin = atob(padded);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    } else {
      return null;
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== 'string' || !parsed) return null;
    if (encodeSessionReferenceUri(parsed) !== uri) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function formatSessionReferenceMention(reference) {
  if (!reference || typeof reference.sessionId !== 'string' || !reference.sessionId) return '';
  const clean = editRefCleanLabel(reference.label, reference.sessionId);
  const escaped = clean.replace(/[\\\]]/gu, (match) => `\\${match}`);
  return `@[${escaped}](${encodeSessionReferenceUri(reference.sessionId)})`;
}

export function formatPluginReferenceMention(reference) {
  if (!reference || !isPluginPackageName(reference.packageName)) return '';
  const clean = editRefCleanLabel(reference.label, reference.packageName);
  const escaped = clean.replace(/[\\\]]/gu, (match) => `\\${match}`);
  return `@[${escaped}](${EDIT_REF_PLUGIN_SCHEME}${reference.packageName})`;
}

export function decodePluginReferenceUri(uri) {
  if (typeof uri !== 'string' || !uri.startsWith(EDIT_REF_PLUGIN_SCHEME)) return null;
  const pkg = uri.slice(EDIT_REF_PLUGIN_SCHEME.length);
  return isPluginPackageName(pkg) ? pkg : null;
}

export function formatEditFileMention(candidate, preserveQuote = false) {
  if (!candidate || typeof candidate.path !== 'string' || !candidate.path) return undefined;
  const pathText = candidate.kind === 'directory' ? `${candidate.path}/` : candidate.path;
  if (/[\u0000-\u001f\u007f-\u009f"]/u.test(pathText)) return undefined;
  const quoted = Boolean(preserveQuote) || /\s/u.test(pathText);
  if (!quoted) return `@${pathText}`;
  if (candidate.kind === 'directory') return `@"${pathText}`;
  return `@"${pathText}"`;
}

export function editReferenceHit(text, caret, end) {
  if (caret !== end || caret == null || typeof text !== 'string') return null;
  const before = text.slice(0, caret);
  const pos = before.length;
  const quoted = /(?:^|[\s([{（【「“，。、：；！？])(@"([^"\r\n]*))$/u.exec(before);
  if (quoted && quoted[1] !== undefined && quoted[2] !== undefined) {
    return {
      start: pos - quoted[1].length,
      caret: pos,
      query: quoted[2],
      quoted: true,
    };
  }
  const plain = /(?:^|[\s([{（【「“，。、：；！？])(@([^\s]*))$/u.exec(before);
  if (!plain || plain[1] === undefined || plain[2] === undefined) return null;
  // Ignore doubled @@ or already-complete canonical @[label](dsh-session:|dsh-plugin:...) tokens.
  if (plain[2].startsWith('@')) return null;
  if (/^\[(?:\\.|[^\\\]])*\]\((?:dsh-session|dsh-plugin):[^\s)]+\)$/u.test(plain[2])) return null;
  // Ignore closed quoted file mentions such as @"path with spaces".
  if (plain[2].length >= 2 && plain[2].startsWith('"') && plain[2].endsWith('"')) return null;
  return {
    start: pos - plain[1].length,
    caret: pos,
    query: plain[2],
    quoted: false,
  };
}

function sameEditReferenceHit(a, b) {
  return Boolean(a && b && a.start === b.start && a.caret === b.caret && a.query === b.query && a.quoted === b.quoted);
}

export function allocateEditRefLabel(knownRefs, { kind = 'session', id, rawLabel, canonicalMention = '' }) {
  const normalizedKind = kind === 'plugin' ? 'plugin' : 'session';
  const targetId = String(id || '');
  const targetKey = `${normalizedKind}:${targetId}`;
  const list = Array.isArray(knownRefs) ? knownRefs : [];
  const existing = list.find((item) => item && editRefKeyOf(item) === targetKey);
  if (existing) {
    return normalizedKind === 'plugin'
      ? { kind: 'plugin', id: targetId, packageName: targetId, label: existing.label, mention: existing.mention }
      : { kind: 'session', id: targetId, sessionId: targetId, label: existing.label, mention: existing.mention };
  }

  const base = editRefCleanLabel(rawLabel, targetId);
  let label = base;
  const labelTaken = (candidate) => list.some((item) => item && editRefKeyOf(item) !== targetKey && item.label === candidate);
  if (labelTaken(label)) {
    const disambiguator = normalizedKind === 'plugin' ? targetId : targetId.slice(-6);
    label = `${base} (${disambiguator})`;
    let suffix = 2;
    while (labelTaken(label)) {
      label = `${base} (${disambiguator}-${suffix})`;
      suffix += 1;
    }
  }

  const schemeToken = normalizedKind === 'plugin' ? '](dsh-plugin:' : '](dsh-session:';
  const useProvidedMention = label === base
    && typeof canonicalMention === 'string'
    && canonicalMention.startsWith('@[')
    && canonicalMention.includes(schemeToken);

  if (normalizedKind === 'plugin') {
    const mention = useProvidedMention ? canonicalMention : formatPluginReferenceMention({ packageName: targetId, label });
    return { kind: 'plugin', id: targetId, packageName: targetId, label, mention };
  }
  const mention = useProvidedMention ? canonicalMention : formatSessionReferenceMention({ sessionId: targetId, label });
  return { kind: 'session', id: targetId, sessionId: targetId, label, mention };
}

export function allocateSessionRefLabel(knownRefs, sessionId, rawLabel, canonicalMention = '') {
  return allocateEditRefLabel(knownRefs, {
    kind: 'session',
    id: sessionId,
    rawLabel,
    canonicalMention,
  });
}

export function allocatePluginRefLabel(knownRefs, packageName, rawLabel, canonicalMention = '') {
  return allocateEditRefLabel(knownRefs, {
    kind: 'plugin',
    id: packageName,
    rawLabel,
    canonicalMention,
  });
}

export function extractInitialEditRefs(ctx, sessionId, messageSeq, bodyText, referenceLabels = []) {
  const refs = [];
  const raw = typeof bodyText === 'string' ? bodyText : '';

  const registerRef = (kind, refId, refLabel, explicitMention = '') => {
    if (typeof refId !== 'string' || !refId) return null;
    if (kind === 'session' && refId === sessionId) return null;
    if (kind === 'plugin' && !isPluginPackageName(refId)) return null;
    const allocated = allocateEditRefLabel(refs, {
      kind,
      id: refId,
      rawLabel: refLabel,
      canonicalMention: explicitMention,
    });
    const key = editRefKeyOf(allocated);
    if (!refs.some((item) => editRefKeyOf(item) === key)) {
      refs.push(allocated);
    }
    return allocated;
  };

  // 1. Normalize any canonical @[label](dsh-session:...) or @[label](dsh-plugin:...) already in the body text.
  const readableText = raw.replace(EDIT_REF_WIRE_PATTERN, (fullMatch, rawLabel, uri) => {
    if (uri.startsWith(EDIT_REF_SESSION_SCHEME)) {
      const decodedId = decodeSessionReferenceUri(uri);
      if (!decodedId || decodedId === sessionId) return fullMatch;
      const allocated = registerRef('session', decodedId, editRefUnescapeLabel(rawLabel), fullMatch);
      return allocated ? `@${allocated.label}` : fullMatch;
    }
    if (uri.startsWith(EDIT_REF_PLUGIN_SCHEME)) {
      const pkg = decodePluginReferenceUri(uri);
      if (!pkg) return fullMatch;
      const allocated = registerRef('plugin', pkg, editRefUnescapeLabel(rawLabel), fullMatch);
      return allocated ? `@${allocated.label}` : fullMatch;
    }
    return fullMatch;
  });

  // 2. Recover structured session references from the immediately following session-reference recall event.
  try {
    const binding = ctx?.sessions?.binding?.(sessionId);
    const entries = binding?.eventSource?.getSnapshot?.()?.entries;
    if (Array.isArray(entries) && typeof messageSeq === 'number') {
      const targetRecallSeq = messageSeq + 1;
      for (const entry of entries) {
        if (!entry || entry.type !== 'event') continue;
        const ev = entry.event;
        if (!ev || ev.type !== 'user/message' || ev.seq !== targetRecallSeq) continue;
        const source = ev.data?.source;
        if (source?.kind === 'session-reference' && Array.isArray(source.references)) {
          for (const item of source.references) {
            if (item && typeof item.sessionId === 'string' && item.sessionId) {
              registerRef('session', item.sessionId, item.label || item.sessionId);
            }
          }
        }
        break;
      }
    }
  } catch {
    // Ignore read errors if eventSource is unavailable.
  }

  // 3. Fallback: if referenceLabels are present but the recall event wasn't in the loaded window,
  //    recover a unique title match from the live session list (never guessing on ambiguous titles).
  if (Array.isArray(referenceLabels) && referenceLabels.length > 0) {
    try {
      const byId = ctx?.sessions?.list?.getSnapshot?.()?.byId;
      if (byId && typeof byId === 'object') {
        const summaries = Object.values(byId).filter((s) => s && typeof s.id === 'string' && s.id !== sessionId);
        for (const label of referenceLabels) {
          if (typeof label !== 'string' || !label) continue;
          if (refs.some((item) => editRefKindOf(item) === 'session' && item.label === label)) continue;
          const matches = summaries.filter((s) => s.title === label || s.id === label);
          if (matches.length === 1) {
            registerRef('session', matches[0].id, label);
          }
        }
      }
    } catch {
      // Ignore fallback lookup errors.
    }
  }

  return { text: readableText, refs };
}

export function extractInitialEditSessionRefs(ctx, sessionId, messageSeq, bodyText, referenceLabels = []) {
  return extractInitialEditRefs(ctx, sessionId, messageSeq, bodyText, referenceLabels);
}

function editRefScanDraft(draft, knownRefs, currentSessionId, onMatch) {
  const text = typeof draft === 'string' ? draft : '';
  const candidates = (Array.isArray(knownRefs) ? knownRefs : [])
    .filter((item) => {
      if (!item || typeof item !== 'object') return false;
      const kind = editRefKindOf(item);
      const id = editRefIdOf(item);
      if (!id) return false;
      if (kind === 'session' && id === currentSessionId) return false;
      if (kind === 'plugin' && !isPluginPackageName(id)) return false;
      return typeof item.label === 'string' && item.label.length > 0;
    })
    .slice()
    .sort((a, b) => b.label.length - a.label.length);

  if (!text) return '';

  const wire = /@\[((?:\\.|[^\\\]])*)\]\(((?:dsh-session|dsh-plugin):[^\s)]+)\)/uy;
  let out = '';
  let cursor = 0;

  while (cursor < text.length) {
    const at = text.indexOf('@', cursor);
    if (at < 0) {
      out += text.slice(cursor);
      break;
    }
    out += text.slice(cursor, at);

    wire.lastIndex = at;
    const explicit = wire.exec(text);
    if (explicit !== null) {
      const uri = explicit[2];
      if (uri.startsWith(EDIT_REF_SESSION_SCHEME)) {
        const decodedId = decodeSessionReferenceUri(uri);
        if (decodedId && decodedId !== currentSessionId) {
          onMatch?.({
            source: 'wire',
            kind: 'session',
            id: decodedId,
            sessionId: decodedId,
            label: editRefUnescapeLabel(explicit[1]),
            mention: explicit[0],
            start: at,
            end: at + explicit[0].length,
          });
        }
      } else if (uri.startsWith(EDIT_REF_PLUGIN_SCHEME)) {
        const pkg = decodePluginReferenceUri(uri);
        if (pkg) {
          onMatch?.({
            source: 'wire',
            kind: 'plugin',
            id: pkg,
            packageName: pkg,
            label: editRefUnescapeLabel(explicit[1]),
            mention: explicit[0],
            start: at,
            end: at + explicit[0].length,
          });
        }
      }
      out += explicit[0];
      cursor = at + explicit[0].length;
      continue;
    }

    let matched = null;
    for (const ref of candidates) {
      if (text.startsWith(ref.label, at + 1)) {
        matched = ref;
        break;
      }
    }
    if (matched) {
      const end = at + 1 + matched.label.length;
      const kind = editRefKindOf(matched);
      const id = editRefIdOf(matched);
      const mention = matched.mention || (kind === 'plugin'
        ? formatPluginReferenceMention({ packageName: id, label: matched.label })
        : formatSessionReferenceMention({ sessionId: id, label: matched.label }));
      onMatch?.(kind === 'plugin'
        ? {
          source: 'label',
          kind: 'plugin',
          id,
          packageName: id,
          label: matched.label,
          mention,
          start: at,
          end,
        }
        : {
          source: 'label',
          kind: 'session',
          id,
          sessionId: id,
          label: matched.label,
          mention,
          start: at,
          end,
        });
      out += mention;
      cursor = end;
      continue;
    }

    out += '@';
    cursor = at + 1;
  }

  return out;
}

export function findActiveEditRefs(draft, knownRefs, currentSessionId = '') {
  const active = [];
  const seenKeys = new Set();
  editRefScanDraft(draft, knownRefs, currentSessionId, (hit) => {
    const key = `${hit.kind}:${hit.id}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      active.push(hit.kind === 'plugin'
        ? { kind: 'plugin', id: hit.id, packageName: hit.id, label: hit.label, mention: hit.mention }
        : { kind: 'session', id: hit.id, sessionId: hit.id, label: hit.label, mention: hit.mention });
    }
  });
  return active;
}

export function findActiveEditSessionRefs(draft, knownRefs, currentSessionId = '') {
  return findActiveEditRefs(draft, knownRefs, currentSessionId);
}

export function serializeEditRefs(draft, knownRefs, currentSessionId = '') {
  const referencedSessionIds = [];
  const referencedPluginPackages = [];
  const seenSessions = new Set();
  const seenPlugins = new Set();
  const text = editRefScanDraft(draft, knownRefs, currentSessionId, (hit) => {
    if (hit.kind === 'plugin') {
      if (!seenPlugins.has(hit.id)) {
        seenPlugins.add(hit.id);
        referencedPluginPackages.push(hit.id);
      }
    } else if (!seenSessions.has(hit.id)) {
      seenSessions.add(hit.id);
      referencedSessionIds.push(hit.id);
    }
  });
  return { text, referencedSessionIds, referencedPluginPackages };
}

export function serializeEditSessionRefs(draft, knownRefs, currentSessionId = '') {
  return serializeEditRefs(draft, knownRefs, currentSessionId);
}

export function removeEditRefFromDraft(draft, ref) {
  if (typeof draft !== 'string' || !draft || !ref) return typeof draft === 'string' ? draft : '';
  const targetKey = editRefKeyOf(ref);
  const targetLabel = ref.label || '';
  const matches = [];
  editRefScanDraft(draft, targetLabel ? [ref] : [], '', (hit) => {
    const hitKey = `${hit.kind}:${hit.id}`;
    if ((targetKey && hitKey === targetKey) || (targetLabel && hit.label === targetLabel)) {
      matches.push(hit);
    }
  });
  if (matches.length === 0) return draft;

  let out = '';
  let cursor = 0;
  for (const hit of matches) {
    let start = hit.start;
    let end = hit.end;
    const beforeChar = start > cursor ? draft.charAt(start - 1) : '';
    const afterChar = end < draft.length ? draft.charAt(end) : '';
    // Collapse one redundant horizontal space left behind by removing the mention token.
    if (afterChar === ' ' && (start === 0 || beforeChar === ' ' || beforeChar === '\n' || beforeChar === '\t')) {
      end += 1;
    } else if (beforeChar === ' ' && (end === draft.length || afterChar === '\n' || /[，。、：；！？,.;:!?)]/u.test(afterChar))) {
      start -= 1;
    }
    out += draft.slice(cursor, Math.max(cursor, start));
    cursor = Math.max(cursor, end);
  }
  out += draft.slice(cursor);
  return out;
}

export function removeSessionRefFromDraft(draft, ref) {
  return removeEditRefFromDraft(draft, ref);
}

export function editReferenceKeyAction(event, menu, composing) {
  if (composing || event.isComposing || event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return undefined;
  const { key, ctrlKey, metaKey, shiftKey, altKey } = event;
  if (key === 'Enter' && (ctrlKey || metaKey) && !shiftKey && !altKey && !(ctrlKey && metaKey)) return 'save';
  if (ctrlKey || metaKey || shiftKey || altKey) return undefined;
  if (key === 'Escape') return menu.status !== 'closed' ? 'dismiss' : event.repeat ? 'wait' : 'cancel';
  if (key === 'Enter' && menu.status === 'loading' && (!menu.items || menu.items.length === 0)) return 'wait';
  if (menu.status === 'closed' || !Array.isArray(menu.items) || menu.items.length === 0) return undefined;
  if (key === 'ArrowUp') return 'previous';
  if (key === 'ArrowDown') return 'next';
  if (key === 'Enter') return 'pick';
  if (key === 'Tab') {
    const active = menu.items[menu.index];
    return active?.drill === true ? 'drill' : 'pick';
  }
  return undefined;
}

function editRefResolveRemote(ctx, name) {
  if (!ctx || typeof ctx !== 'object') return null;
  if (typeof ctx.get === 'function') {
    const colon = ctx.get(`remote:${name}`);
    if (colon) return colon;
    const dot = ctx.get(`remote.${name}`);
    if (dot) return dot;
    const root = ctx.get('remote');
    if (root && root[name]) return root[name];
  }
  return ctx.remote?.[name] || null;
}

function editRefResolveLocalized(ctx, value) {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  try {
    if (typeof ctx?.locale?.resolveText === 'function') {
      const resolved = ctx.locale.resolveText(value);
      if (typeof resolved === 'string' && resolved) return resolved;
    }
  } catch { /* ignore */ }
  const lang = resolveActiveLocaleCode(ctx);
  if (typeof value[lang] === 'string' && value[lang]) return value[lang];
  if (typeof value.zh === 'string' && value.zh) return value.zh;
  if (typeof value.en === 'string' && value.en) return value.en;
  for (const v of Object.values(value)) {
    if (typeof v === 'string' && v) return v;
  }
  return '';
}

function editRefLocalizedValues(value) {
  if (typeof value === 'string') return value ? [value] : [];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).filter((v) => typeof v === 'string' && v);
}

function editRefAbbreviateHome(cwd, home) {
  if (typeof cwd !== 'string' || !cwd) return '';
  if (typeof home === 'string' && home && (cwd === home || cwd.startsWith(`${home}/`) || cwd.startsWith(`${home}\\`))) {
    return `~${cwd.slice(home.length)}`;
  }
  return cwd;
}

function editRefRelativeTime(ts, now, translate) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  const diffSec = Math.max(0, Math.floor((now - n) / 1000));
  if (diffSec < 60) return translate('edit.refTimeNow');
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return translate('edit.refTimeMinutes').replace('{n}', String(mins));
  const hours = Math.floor(mins / 60);
  if (hours < 24) return translate('edit.refTimeHours').replace('{n}', String(hours));
  const days = Math.floor(hours / 24);
  if (days < 30) return translate('edit.refTimeDays').replace('{n}', String(days));
  const months = Math.floor(days / 30);
  if (months < 12) return translate('edit.refTimeMonths').replace('{n}', String(months));
  return translate('edit.refTimeYears').replace('{n}', String(Math.floor(days / 365)));
}

function editRefApplyFilter(allItems, filter) {
  if (filter === 'sessions') return allItems.filter((item) => item.kind === 'session');
  if (filter === 'files') return allItems.filter((item) => item.kind === 'file');
  if (filter === 'plugins') return allItems.filter((item) => item.kind === 'plugin');
  return allItems;
}

function editRefCountItems(allItems) {
  let sessions = 0;
  let files = 0;
  let plugins = 0;
  for (const item of allItems) {
    if (item.kind === 'session') sessions += 1;
    else if (item.kind === 'file') files += 1;
    else if (item.kind === 'plugin') plugins += 1;
  }
  return { all: allItems.length, sessions, files, plugins };
}

export function createEditReferencePicker(ctx, sessionId, publish, options = {}) {
  const translate = typeof options.translate === 'function' ? options.translate : (key) => key;
  const isHiddenSideChat = typeof options.isHiddenSideChat === 'function' ? options.isHiddenSideChat : null;
  const lifetime = new AbortController();
  let state = CLOSED_EDIT_REFERENCES;
  let hit = null;
  let filter = 'all';
  let activeAbort = null;
  let requestSeq = 0;
  let pluginCatalog = null;
  let pluginCatalogPending = null;

  function show(next) {
    if (lifetime.signal.aborted || state === next) return;
    state = next;
    publish(next);
  }

  function abortActiveRequest() {
    if (activeAbort) {
      try { activeAbort.abort(); } catch { /* ignore */ }
      activeAbort = null;
    }
  }

  function dismiss() {
    abortActiveRequest();
    filter = 'all';
    show(CLOSED_EDIT_REFERENCES);
  }

  function highlight(index) {
    if (state.status !== 'closed' && state.items[index] && index !== state.index) {
      show({ ...state, index });
    }
  }

  function setFilter(nextFilter) {
    if (nextFilter !== 'all' && nextFilter !== 'sessions' && nextFilter !== 'files' && nextFilter !== 'plugins') return;
    if (filter === nextFilter) return;
    filter = nextFilter;
    if (state.status === 'closed') return;
    const filtered = editRefApplyFilter(state.allItems, filter);
    show({
      ...state,
      filter,
      items: filtered,
      index: 0,
    });
  }

  async function loadPluginCatalog(pluginManager) {
    if (pluginCatalog !== null) return pluginCatalog;
    if (!pluginCatalogPending) {
      pluginCatalogPending = Promise.resolve(pluginManager.listBundles({}))
        .then((res) => {
          if (res?.ok && Array.isArray(res.value)) {
            pluginCatalog = res.value;
            return pluginCatalog;
          }
          return null;
        })
        .catch(() => null)
        .finally(() => { pluginCatalogPending = null; });
    }
    return pluginCatalogPending;
  }

  async function fetchCandidates(currentHit, signal) {
    const sessionResolver = editRefResolveRemote(ctx, 'sessionReferenceResolver');
    const fileRefService = editRefResolveRemote(ctx, 'fileReferences');
    const pluginManager = editRefResolveRemote(ctx, 'pluginManager');
    const canSearchSessions = !currentHit.quoted && typeof sessionResolver?.candidates === 'function';
    const canSearchFiles = typeof fileRefService?.list === 'function';
    const canSearchPlugins = !currentHit.quoted && typeof pluginManager?.listBundles === 'function';

    if (!canSearchSessions && !canSearchFiles && !canSearchPlugins) {
      throw new Error('Reference providers unavailable');
    }

    let attempted = 0;
    let succeeded = 0;

    const runSessionLookup = async () => {
      if (!canSearchSessions) return [];
      attempted += 1;
      try {
        const res = await sessionResolver.candidates(sessionId, currentHit.query, signal);
        if (res?.ok && Array.isArray(res.value)) {
          succeeded += 1;
          return res.value;
        }
        return [];
      } catch (err) {
        if (signal.aborted) throw err;
        return [];
      }
    };

    const runFileLookup = async () => {
      if (!canSearchFiles) return [];
      attempted += 1;
      try {
        const res = await fileRefService.list(sessionId, currentHit.query, signal);
        if (res?.ok && Array.isArray(res.value)) {
          succeeded += 1;
          return res.value;
        }
        return [];
      } catch (err) {
        if (signal.aborted) throw err;
        return [];
      }
    };

    const runPluginLookup = async () => {
      if (!canSearchPlugins) return [];
      attempted += 1;
      try {
        const bundles = await loadPluginCatalog(pluginManager);
        if (signal.aborted) return [];
        if (Array.isArray(bundles)) {
          succeeded += 1;
          return bundles;
        }
        return [];
      } catch (err) {
        if (signal.aborted) throw err;
        return [];
      }
    };

    const [sessionRaw, fileRaw, pluginRaw] = await Promise.all([
      runSessionLookup(),
      runFileLookup(),
      runPluginLookup(),
    ]);
    if (signal.aborted) return null;
    if (attempted > 0 && succeeded === 0) {
      throw new Error('Reference lookup failed');
    }

    const now = Date.now();
    const remoteRoot = typeof ctx?.get === 'function' ? ctx.get('remote') : ctx?.remote;
    const home = remoteRoot?.$host?.home;
    const listed = ctx?.sessions?.list?.getSnapshot?.()?.byId || {};
    const workspacesSvc = typeof ctx?.get === 'function' ? (ctx.get('workspaces') || ctx.workspaces) : ctx?.workspaces;
    const archivedList = workspacesSvc?.list?.getSnapshot?.()?.archivedSessionIds;
    const archivedIds = new Set(Array.isArray(archivedList) ? archivedList : []);

    const childSessionItems = [];
    const regularSessionItems = [];
    for (const cand of sessionRaw) {
      if (!cand || typeof cand.sessionId !== 'string' || !cand.sessionId || cand.sessionId === sessionId) continue;
      const summary = listed[cand.sessionId];
      // Exclude archived sessions and ephemeral side-chat forks so @ menus stay free of closed duplicates.
      if (archivedIds.has(cand.sessionId) || summary?.archived === true) continue;
      if (summary?.origin === 'side' || isHiddenSideChat?.(cand.sessionId)) continue;
      const isChild = summary?.origin === 'subagent' && summary?.parentId === sessionId;
      const label = editRefCleanLabel(cand.displayTitle ?? cand.label, cand.sessionId);
      const age = editRefRelativeTime(summary?.updatedAt ?? cand.createdAt, now, translate);
      const location = cand.sameWorkspace
        ? ''
        : (cand.cwd ? editRefAbbreviateHome(cand.cwd, home) : translate('edit.refNoCwd'));
      const description = [location, age].filter(Boolean).join(' · ');
      const row = {
        key: `session:${cand.sessionId}`,
        kind: 'session',
        sessionId: cand.sessionId,
        name: label,
        label,
        mention: typeof cand.mention === 'string' && cand.mention ? cand.mention : formatSessionReferenceMention({ sessionId: cand.sessionId, label }),
        description,
        section: isChild ? 'subagents' : 'sessions',
        sectionLabel: translate(isChild ? 'edit.refSectionSubagents' : 'edit.refSectionSessions'),
        drill: false,
      };
      if (isChild) childSessionItems.push(row);
      else regularSessionItems.push(row);
    }

    const fileItems = [];
    for (const cand of fileRaw) {
      if (!cand || typeof cand.path !== 'string' || !cand.path) continue;
      const mention = formatEditFileMention(cand, currentHit.quoted);
      if (!mention) continue;
      const slash = cand.path.lastIndexOf('/');
      const base = cand.path.slice(slash + 1);
      const parent = slash < 0 ? '' : cand.path.slice(0, slash);
      const isDir = cand.kind === 'directory';
      fileItems.push({
        key: `file:${cand.kind}:${cand.path}`,
        kind: 'file',
        fileKind: cand.kind === 'directory' ? 'directory' : 'file',
        path: cand.path,
        name: isDir ? `${base}/` : base,
        label: base,
        mention,
        description: parent,
        section: 'files',
        sectionLabel: translate('edit.refSectionFiles'),
        drill: isDir,
      });
    }

    const needle = currentHit.query.trim().toLowerCase();
    const pluginItems = pluginRaw
      .filter((bundle) => bundle && bundle.installed === true && isPluginPackageName(bundle.name))
      .map((bundle) => {
        const title = editRefCleanLabel(editRefResolveLocalized(ctx, bundle.meta?.title), bundle.name);
        const description = editRefResolveLocalized(ctx, bundle.meta?.description) || bundle.description || '';
        const searchPool = [
          bundle.name,
          title,
          ...editRefLocalizedValues(bundle.meta?.title),
          ...editRefLocalizedValues(bundle.meta?.description),
          ...(typeof bundle.description === 'string' && bundle.description ? [bundle.description] : []),
        ];
        return { packageName: bundle.name, title, description, searchPool };
      })
      .filter((row) => needle === '' || row.searchPool.some((v) => v.toLowerCase().includes(needle)))
      .sort((a, b) => (
        Number(b.title.toLowerCase().startsWith(needle)) - Number(a.title.toLowerCase().startsWith(needle))
        || a.packageName.localeCompare(b.packageName)
      ))
      .map((row) => ({
        key: `plugin:${row.packageName}`,
        kind: 'plugin',
        packageName: row.packageName,
        name: row.title,
        alias: row.title.toLowerCase() !== row.packageName.toLowerCase() ? row.packageName : '',
        label: row.title,
        mention: formatPluginReferenceMention({ packageName: row.packageName, label: row.title }),
        description: row.description,
        section: 'plugins',
        sectionLabel: translate('edit.refSectionPlugins'),
        drill: false,
      }));

    const pathFirst = currentHit.quoted || currentHit.query.includes('/') || currentHit.query.startsWith('.');
    return pathFirst
      ? [...fileItems, ...childSessionItems, ...regularSessionItems, ...pluginItems]
      : [...childSessionItems, ...regularSessionItems, ...fileItems, ...pluginItems];
  }

  return {
    track(text, caret, end) {
      if (lifetime.signal.aborted) return null;
      const next = editReferenceHit(text, caret, end);
      if (sameEditReferenceHit(next, hit)) return null;
      hit = next;
      abortActiveRequest();
      if (!hit) {
        filter = 'all';
        show(CLOSED_EDIT_REFERENCES);
        return null;
      }

      const effectiveFilter = hit.quoted ? 'files' : filter;

      const mySeq = ++requestSeq;
      const reqAbort = new AbortController();
      activeAbort = reqAbort;
      const onLifetimeAbort = () => reqAbort.abort();
      lifetime.signal.addEventListener('abort', onLifetimeAbort, { once: true });

      const keepPrevious = state.status === 'ready' && state.allItems.length > 0;
      if (keepPrevious) {
        show({
          ...state,
          filter: effectiveFilter,
          query: hit.query,
          quoted: hit.quoted,
          loading: true,
        });
      } else {
        show({
          status: 'loading',
          trigger: '@',
          filter: effectiveFilter,
          query: hit.query,
          quoted: hit.quoted,
          items: [],
          allItems: [],
          counts: { all: 0, sessions: 0, files: 0, plugins: 0 },
          index: 0,
          loading: true,
        });
      }

      const capturedHit = hit;
      const work = fetchCandidates(capturedHit, reqAbort.signal).then((allItems) => {
        if (lifetime.signal.aborted || reqAbort.signal.aborted || mySeq !== requestSeq || state.status === 'closed') {
          return;
        }
        const safeAll = Array.isArray(allItems) ? allItems : [];
        const counts = editRefCountItems(safeAll);
        const activeFilter = capturedHit.quoted ? 'files' : filter;
        const filtered = editRefApplyFilter(safeAll, activeFilter);
        show({
          status: 'ready',
          trigger: '@',
          filter: activeFilter,
          query: capturedHit.query,
          quoted: capturedHit.quoted,
          items: filtered,
          allItems: safeAll,
          counts,
          index: 0,
          loading: false,
        });
      }, () => {
        if (lifetime.signal.aborted || reqAbort.signal.aborted || mySeq !== requestSeq || state.status === 'closed') {
          return;
        }
        const activeFilter = capturedHit.quoted ? 'files' : filter;
        show({
          status: 'error',
          trigger: '@',
          filter: activeFilter,
          query: capturedHit.query,
          quoted: capturedHit.quoted,
          items: [],
          allItems: [],
          counts: { all: 0, sessions: 0, files: 0, plugins: 0 },
          index: 0,
          loading: false,
        });
      }).finally(() => {
        lifetime.signal.removeEventListener('abort', onLifetimeAbort);
        if (activeAbort === reqAbort) activeAbort = null;
      });
      return work;
    },
    highlight,
    setFilter,
    move(delta) {
      const n = state.items.length;
      if (n) highlight((state.index + delta + n) % n);
    },
    pick(index, text, caret, end, pickOptions = {}) {
      if (lifetime.signal.aborted || state.status === 'closed' || !state.items[index]
        || !sameEditReferenceHit(hit, editReferenceHit(text, caret, end))) {
        return null;
      }
      const item = state.items[index];
      const action = pickOptions.action || 'pick';
      const before = text.slice(0, hit.start);
      const after = text.slice(caret);
      const leadingSpace = before && !/\s$/.test(before) ? ' ' : '';

      if (item.kind === 'file' && item.drill && action === 'drill') {
        const token = `${leadingSpace}${item.mention}`;
        return {
          kind: 'drill',
          text: before + token + after,
          caret: before.length + token.length,
        };
      }

      if (item.kind === 'file') {
        const token = `${leadingSpace}${item.mention}`;
        const suffix = after.startsWith(' ') ? after : ` ${after}`;
        dismiss();
        return {
          kind: 'file',
          text: before + token + suffix,
          caret: before.length + token.length + 1,
        };
      }

      if (item.kind === 'session') {
        const activeRefs = Array.isArray(pickOptions.activeRefs) ? pickOptions.activeRefs : [];
        const knownRefs = Array.isArray(pickOptions.knownRefs) ? pickOptions.knownRefs : activeRefs;
        const activeSessions = activeRefs.filter((ref) => editRefKindOf(ref) === 'session');
        const alreadyActive = activeSessions.some((ref) => editRefIdOf(ref) === item.sessionId);
        if (!alreadyActive && activeSessions.length >= MAX_EDIT_SESSION_REFERENCES) {
          return { kind: 'limit-exceeded', refKind: 'session', max: MAX_EDIT_SESSION_REFERENCES };
        }
        const ref = allocateSessionRefLabel(knownRefs, item.sessionId, item.label, item.mention);
        const token = `${leadingSpace}@${ref.label}`;
        const suffix = after.startsWith(' ') ? after : ` ${after}`;
        dismiss();
        return {
          kind: 'session',
          ref,
          text: before + token + suffix,
          caret: before.length + token.length + 1,
        };
      }

      if (item.kind === 'plugin') {
        const activeRefs = Array.isArray(pickOptions.activeRefs) ? pickOptions.activeRefs : [];
        const knownRefs = Array.isArray(pickOptions.knownRefs) ? pickOptions.knownRefs : activeRefs;
        const activePlugins = activeRefs.filter((ref) => editRefKindOf(ref) === 'plugin');
        const alreadyActive = activePlugins.some((ref) => editRefIdOf(ref) === item.packageName);
        if (!alreadyActive && activePlugins.length >= MAX_EDIT_PLUGIN_REFERENCES) {
          return { kind: 'limit-exceeded', refKind: 'plugin', max: MAX_EDIT_PLUGIN_REFERENCES };
        }
        const ref = allocatePluginRefLabel(knownRefs, item.packageName, item.label, item.mention);
        const token = `${leadingSpace}@${ref.label}`;
        const suffix = after.startsWith(' ') ? after : ` ${after}`;
        dismiss();
        return {
          kind: 'plugin',
          ref,
          text: before + token + suffix,
          caret: before.length + token.length + 1,
        };
      }

      return null;
    },
    dismiss,
    dispose() {
      abortActiveRequest();
      lifetime.abort();
    },
  };
}
