export const PLUGIN_ID = 'dsh-margin';
// Must equal the npm package name: the browser module loader keys the client
// factory by it, and the bundle patch resolves the package by the same name.
export const PLUGIN_PACKAGE_NAME = '@sail-fang/dsh-margin';
export const LOCALE_NS = 'dshSide';
export const API_PATH = '/api/dsh-side';

export const SIDE_CHAT_TAB_ID = 'dsh-margin/chat';
export const SIDE_CHAT_KIND = 'dsh-side-chat';
export const SIDE_CHAT_PROTOCOL = 'dsh-side-chat';
export const SIDE_CHAT_ADDRESS_PREFIX = 'dsh-resource://dsh-side-chat/session/';

export const ANNOTATIONS_TAB_ID = 'dsh-margin/annotations';
export const ANNOTATIONS_KIND = 'dsh-side-annotations';

export const ANNOTATION_TAGS = Object.freeze(['comment', 'fix', 'question', 'note']);
export const ANNOTATION_STATUSES = Object.freeze(['open', 'resolved']);

export const MAX_SELECTED_TEXT = 8000;
export const MAX_COMMENT_TEXT = 8000;
export const MAX_ANCHOR_CONTEXT = 80;
export const MAX_ANNOTATIONS_PER_SESSION = 500;
export const MAX_BODY_BYTES = 256 * 1024;

export function isValidTag(tag) {
  return typeof tag === 'string' && ANNOTATION_TAGS.includes(tag);
}

export function isValidStatus(status) {
  return typeof status === 'string' && ANNOTATION_STATUSES.includes(status);
}

export function sanitizeString(value, maxLen) {
  if (typeof value !== 'string') return '';
  const trimmed = value.replace(/\r\n/g, '\n').trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function buildSideChatAddress({ sideSessionId, parentSessionId = '', forkAtSeq = null }) {
  if (typeof sideSessionId !== 'string' || sideSessionId.trim() === '') {
    throw new Error('sideSessionId must be a non-empty string');
  }
  const params = new URLSearchParams();
  if (typeof parentSessionId === 'string' && parentSessionId.trim() !== '') {
    params.set('parent', parentSessionId.trim());
  }
  if (typeof forkAtSeq === 'number' && Number.isSafeInteger(forkAtSeq) && forkAtSeq >= 0) {
    params.set('forkAtSeq', String(forkAtSeq));
  }
  const qs = params.toString();
  return `${SIDE_CHAT_ADDRESS_PREFIX}${encodeURIComponent(sideSessionId.trim())}${qs ? `?${qs}` : ''}`;
}

export function parseSideChatAddress(value) {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== SIDE_CHAT_PROTOCOL) {
    return undefined;
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 2 || parts[0] !== 'session') return undefined;
  let sideSessionId;
  try {
    sideSessionId = decodeURIComponent(parts[1]);
  } catch {
    return undefined;
  }
  if (!sideSessionId) return undefined;
  const parentRaw = url.searchParams.get('parent');
  const seqRaw = url.searchParams.get('forkAtSeq');
  let forkAtSeq = null;
  if (seqRaw !== null && seqRaw !== '') {
    const parsed = Number(seqRaw);
    if (!Number.isSafeInteger(parsed) || parsed < 0) return undefined;
    forkAtSeq = parsed;
  }
  return {
    sideSessionId,
    parentSessionId: parentRaw && parentRaw.trim() ? parentRaw.trim() : null,
    forkAtSeq,
  };
}
