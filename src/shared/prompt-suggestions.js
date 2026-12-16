const MAX_SUGGESTION_OPTIONS = 5;
const MAX_OPTION_LENGTH = 200;
const MAX_HOLDBACK_CHARS = 900;

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const COMPLETE_OPTIONS_RE = /(?:^|[\r\n])([ \t]*(?:\*{1,2})?\[OPTIONS(?:\s+(?:multi|single))?\s*[:：]\s*([^\r\n]+?)\](?:\*{1,2})?[ \t]*)$/i;
const GLUED_OPTIONS_RE = /([ \t]*\[OPTIONS(?:\s+(?:multi|single))?\s*[:：]\s*([^\r\n]+?)\][ \t]*)$/i;
export const HEAD_PREFIX = '[OPTIONS:';
const HEAD_VARIANTS = ['[OPTIONS:', '[OPTIONS：', '[OPTIONS MULTI:', '[OPTIONS MULTI：', '[OPTIONS SINGLE:', '[OPTIONS SINGLE：'];

function isInsideOpenCodeFence(text, upToIndex) {
  const prefix = text.slice(0, upToIndex);
  const lines = prefix.split(/\r?\n/);
  let openFence = null;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trimStart();
    const m = /^(`{3,}|~{3,})/.exec(trimmed);
    if (!m) continue;
    const fence = m[1];
    if (!openFence) {
      openFence = { char: fence[0], len: fence.length };
    } else if (fence[0] === openFence.char && fence.length >= openFence.len && trimmed.slice(fence.length).trim() === '') {
      openFence = null;
    }
  }
  return openFence !== null;
}

function isInsideInlineBacktick(lineBeforeMarker) {
  let ticks = 0;
  for (let i = 0; i < lineBeforeMarker.length; i += 1) {
    if (lineBeforeMarker[i] === '`') ticks += 1;
  }
  return ticks % 2 === 1;
}

function splitOptionLabels(rawBody) {
  const parts = [];
  let current = '';
  for (let i = 0; i < rawBody.length; i += 1) {
    const ch = rawBody[i];
    if (ch === '\\' && i + 1 < rawBody.length && (rawBody[i + 1] === '|' || rawBody[i + 1] === '｜')) {
      current += rawBody[i + 1];
      i += 1;
      continue;
    }
    if (ch === '|' || ch === '｜') {
      parts.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current);

  const seen = new Set();
  const options = [];
  for (const part of parts) {
    let label = part.trim().replace(/\s+/g, ' ');
    if ((label.startsWith('"') && label.endsWith('"')) || (label.startsWith('“') && label.endsWith('”'))) {
      label = label.slice(1, -1).trim();
    }
    if (!label || label.length > MAX_OPTION_LENGTH) continue;
    if (seen.has(label)) continue;
    seen.add(label);
    options.push(label);
    if (options.length >= MAX_SUGGESTION_OPTIONS) break;
  }
  return options;
}

/**
 * Extract a trailing `[OPTIONS: A | B | C]` tag from an assistant reply.
 * Returns `{ cleanText, options, matched }`.
 * Never matches inside fenced code blocks, inline backticks, or mid-response prose.
 */
export function extractTrailingOptions(text) {
  const raw = typeof text === 'string' ? text : '';
  if (!raw || !/\[options/i.test(raw)) {
    return { cleanText: raw, options: [], matched: false };
  }

  const trimmedEnd = raw.replace(/[ \t\r\n]+$/, '');
  if (!trimmedEnd) {
    return { cleanText: raw, options: [], matched: false };
  }

  // Case 1: Standalone final line `[OPTIONS: ...]` (optionally bold/italic wrapped, never backticked).
  let match = COMPLETE_OPTIONS_RE.exec(trimmedEnd);
  let markerStart = -1;
  let body = '';

  if (match) {
    const fullLine = match[1];
    markerStart = trimmedEnd.length - fullLine.length;
    body = match[2];
  } else {
    // Case 2: Glued to the end of the final line: `Some reply. [OPTIONS: A | B]`
    match = GLUED_OPTIONS_RE.exec(trimmedEnd);
    if (match) {
      markerStart = trimmedEnd.length - match[1].length;
      const lastNewline = trimmedEnd.lastIndexOf('\n', markerStart);
      const lineBefore = trimmedEnd.slice(lastNewline + 1, markerStart);
      if (isInsideInlineBacktick(lineBefore)) {
        return { cleanText: raw, options: [], matched: false };
      }
      body = match[2];
    }
  }

  if (markerStart < 0) {
    return { cleanText: raw, options: [], matched: false };
  }
  if (isInsideOpenCodeFence(trimmedEnd, markerStart)) {
    return { cleanText: raw, options: [], matched: false };
  }
  // Reject nested `[OPTIONS:` inside the matched body (e.g. prose quoting the marker).
  if (/\[options(?:\s+(?:multi|single))?\s*[:：]/i.test(body)) {
    return { cleanText: raw, options: [], matched: false };
  }

  const options = splitOptionLabels(body);
  if (options.length === 0) {
    return { cleanText: raw, options: [], matched: false };
  }

  const cleanText = trimmedEnd.slice(0, markerStart).replace(/[ \t\r\n]+$/, '');
  return { cleanText, options, matched: true };
}

function isPotentialMarkerTail(tail) {
  if (!tail || tail.length > MAX_HOLDBACK_CHARS) return false;
  // Optional leading bold/italic wrapper before `[`
  let s = tail.replace(/^\*{1,2}/, '');
  if (!s) return true;
  if (s[0] !== '[') return false;
  const upper = s.toUpperCase();

  // Check if `upper` is still a prefix of any valid `[OPTIONS...:` head.
  for (const variant of HEAD_VARIANTS) {
    if (variant.startsWith(upper)) return true;
  }

  // Otherwise it must already begin with a full `[OPTIONS...:` header.
  const openMatch = /^\[OPTIONS(?:\s+(?:MULTI|SINGLE))?\s*[:：]/i.exec(s);
  if (!openMatch) return false;

  const afterOpen = s.slice(openMatch[0].length);
  // Markers are single-line.
  if (/[\r\n]/.test(afterOpen.replace(/[ \t\r\n]+$/, ''))) {
    // Allow trailing newlines ONLY after a closing `]`.
    const closeIdx = afterOpen.indexOf(']');
    if (closeIdx === -1) return false;
    const afterClose = afterOpen.slice(closeIdx + 1);
    return /^(?:\*{1,2})?[ \t\r\n]*$/.test(afterClose);
  }
  const closeIdx = afterOpen.indexOf(']');
  if (closeIdx === -1) {
    // Still streaming options inside `[OPTIONS: ...`
    return !/\[OPTIONS(?:\s+(?:MULTI|SINGLE))?\s*[:：]/i.test(afterOpen);
  }
  const afterClose = afterOpen.slice(closeIdx + 1);
  // Allow only optional `**` and whitespace after `]`. Any prose invalidates the marker.
  return /^(?:\*{1,2})?[ \t\r\n]*$/.test(afterClose);
}

function computeSafeEmitEnd(fullText, emittedLength) {
  const len = fullText.length;
  if (len <= emittedLength) return emittedLength;

  // Locate the last non-whitespace character so we can hold back trailing blank lines/spaces
  // that might precede a `[OPTIONS: ...]` line.
  let endNonWs = len;
  while (endNonWs > emittedLength && /[ \t\r\n]/.test(fullText[endNonWs - 1])) {
    endNonWs -= 1;
  }

  // Search backward on the final non-empty line for a `[` or `*` that could start `[OPTIONS:`.
  const lineStart = Math.max(emittedLength, fullText.lastIndexOf('\n', Math.max(0, endNonWs - 1)) + 1);
  const lastLine = fullText.slice(lineStart, endNonWs);

  if (lastLine.length > 0 && !isInsideOpenCodeFence(fullText, lineStart)) {
    // Try candidate start positions of `*` or `[` on the final line (leftmost valid candidate wins).
    for (let i = 0; i < lastLine.length; i += 1) {
      const ch = lastLine[i];
      if (ch !== '[' && ch !== '*') continue;
      if (ch === '*' && i > 0 && !/[ \t]/.test(lastLine[i - 1])) continue;
      const before = lastLine.slice(0, i);
      if (isInsideInlineBacktick(before)) continue;
      const candidateTail = fullText.slice(lineStart + i);
      if (isPotentialMarkerTail(candidateTail)) {
        // Hold back starting from the whitespace immediately preceding this marker.
        let holdFrom = lineStart + i;
        while (holdFrom > emittedLength && /[ \t\r\n]/.test(fullText[holdFrom - 1])) {
          holdFrom -= 1;
        }
        return holdFrom;
      }
    }
  }

  // No marker in progress yet, but hold back trailing newlines/spaces (up to a few chars)
  // so a subsequent `\n\n[OPTIONS:` doesn't leave stray blank lines in the live stream.
  if (endNonWs < len && len - endNonWs <= 16) {
    return endNonWs;
  }
  return len;
}

/**
 * Stateful hold-back filter for streaming `text-delta` chunks.
 * Strips a trailing `[OPTIONS: ...]` line cleanly without ever flashing raw markup.
 */
export function createOptionsStreamFilter() {
  let fullText = '';
  let emittedLength = 0;

  return {
    push(delta) {
      if (typeof delta !== 'string' || delta.length === 0) return '';
      fullText += delta;
      const safeEnd = computeSafeEmitEnd(fullText, emittedLength);
      if (safeEnd <= emittedLength) return '';
      const out = fullText.slice(emittedLength, safeEnd);
      emittedLength = safeEnd;
      return out;
    },
    finish() {
      const parsed = extractTrailingOptions(fullText);
      const finalText = parsed.matched ? parsed.cleanText : fullText;
      let flushDelta = '';
      if (finalText.length > emittedLength) {
        flushDelta = finalText.slice(emittedLength);
        emittedLength = finalText.length;
      }
      return {
        flushDelta,
        finalText,
        options: parsed.options,
        matched: parsed.matched,
      };
    },
    getRawText() {
      return fullText;
    },
  };
}

export function suggestionJoinSeparator(options, draft = '') {
  const sample = `${draft} ${(Array.isArray(options) ? options.join(' ') : '')}`;
  return CJK_RE.test(sample) ? '，' : ', ';
}

const SEP_SUFFIX_RE = /(?:[，,、]\s*|\s+)$/;

/**
 * Infer which suggestion options are currently present at the tail of `draft`.
 * Mirrors Kiro Crew's `T2(draft, options)` scanner while supporting both `，` and `, `.
 */
export function derivePickedOptions(draft, options) {
  const list = Array.isArray(options) ? options.filter((o) => typeof o === 'string' && o) : [];
  if (!draft || list.length === 0) return [];
  const picked = [];
  let rest = String(draft).trimEnd();
  while (rest) {
    const candidates = list
      .filter((opt) => !picked.includes(opt) && (
        rest === opt
        || rest.endsWith(`，${opt}`)
        || rest.endsWith(`, ${opt}`)
        || rest.endsWith(`,${opt}`)
      ))
      .sort((a, b) => b.length - a.length);
    const hit = candidates[0];
    if (!hit) break;
    picked.unshift(hit);
    if (rest === hit) {
      rest = '';
      break;
    }
    const before = rest.slice(0, rest.length - hit.length);
    rest = before.replace(/(?:[，,]\s*)$/, '');
  }
  return picked;
}

/**
 * Toggle `option` into or out of `draft` while preserving any user-typed prefix.
 * Returns `{ draft, picked }` where `picked` is the ordered array of selected options.
 */
export function toggleSuggestionInDraft(draft, pickedList, option, allOptions = []) {
  const currentDraft = typeof draft === 'string' ? draft : '';
  const prevPicked = Array.isArray(pickedList) ? pickedList.filter(Boolean) : [];
  const sep = suggestionJoinSeparator(allOptions.length > 0 ? allOptions : [option], currentDraft);

  // Compute user-typed prefix by peeling currently tracked picked options from the tail of `currentDraft`.
  let prefix = currentDraft.trimEnd();
  if (prevPicked.length > 0) {
    const joinedVariants = [
      prevPicked.join('，'),
      prevPicked.join(', '),
      prevPicked.join(sep),
    ];
    let stripped = false;
    for (const joined of joinedVariants) {
      if (prefix === joined) {
        prefix = '';
        stripped = true;
        break;
      }
      if (prefix.endsWith(joined)) {
        const head = prefix.slice(0, prefix.length - joined.length);
        if (head === '' || SEP_SUFFIX_RE.test(head)) {
          prefix = head.replace(SEP_SUFFIX_RE, '');
          stripped = true;
          break;
        }
      }
    }
    if (!stripped) {
      // Fallback: peel individual tail items if user lightly edited spacing.
      const inferred = derivePickedOptions(currentDraft, prevPicked);
      if (inferred.length > 0) {
        let rest = prefix;
        for (let i = inferred.length - 1; i >= 0; i -= 1) {
          const item = inferred[i];
          if (rest === item) {
            rest = '';
          } else if (rest.endsWith(item)) {
            rest = rest.slice(0, rest.length - item.length).replace(/(?:[，,]\s*)$/, '');
          }
        }
        prefix = rest;
      }
    }
  }

  let nextPicked;
  if (prevPicked.includes(option)) {
    nextPicked = prevPicked.filter((item) => item !== option);
  } else {
    nextPicked = [...prevPicked, option];
  }

  const joinedNext = nextPicked.join(sep);
  let nextDraft;
  if (!prefix) {
    nextDraft = joinedNext;
  } else if (!joinedNext) {
    nextDraft = prefix;
  } else {
    nextDraft = `${prefix}${sep}${joinedNext}`;
  }

  return { draft: nextDraft, picked: nextPicked };
}
