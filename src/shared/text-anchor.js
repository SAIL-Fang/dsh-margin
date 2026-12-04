import { MAX_ANCHOR_CONTEXT } from './constants.js';

export function normalizeWhitespace(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/\s+/g, ' ').trim();
}

export function buildTextAnchor(fullText, startOffset, endOffset, meta = {}) {
  const source = typeof fullText === 'string' ? fullText : '';
  const safeStart = Math.max(0, Math.min(source.length, Number(startOffset) || 0));
  const safeEnd = Math.max(safeStart, Math.min(source.length, Number(endOffset) || safeStart));
  const exact = source.slice(safeStart, safeEnd);
  const prefix = source.slice(Math.max(0, safeStart - MAX_ANCHOR_CONTEXT), safeStart);
  const suffix = source.slice(safeEnd, Math.min(source.length, safeEnd + MAX_ANCHOR_CONTEXT));
  return {
    exact,
    prefix,
    suffix,
    sourceKind: typeof meta.sourceKind === 'string' && meta.sourceKind ? meta.sourceKind : 'chat',
    label: typeof meta.label === 'string' && meta.label ? meta.label.slice(0, 120) : '',
  };
}

function suffixMatchScore(haystackBefore, prefix) {
  if (!prefix || !haystackBefore) return 0;
  let score = 0;
  const max = Math.min(haystackBefore.length, prefix.length);
  for (let i = 1; i <= max; i += 1) {
    if (haystackBefore[haystackBefore.length - i] === prefix[prefix.length - i]) {
      score += 1;
    } else {
      break;
    }
  }
  return score;
}

function prefixMatchScore(haystackAfter, suffix) {
  if (!suffix || !haystackAfter) return 0;
  let score = 0;
  const max = Math.min(haystackAfter.length, suffix.length);
  for (let i = 0; i < max; i += 1) {
    if (haystackAfter[i] === suffix[i]) {
      score += 1;
    } else {
      break;
    }
  }
  return score;
}

function buildNormalizedIndexMap(text) {
  let normalized = '';
  const map = [];
  let inSpace = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (!inSpace && normalized.length > 0) {
        normalized += ' ';
        map.push(i);
        inSpace = true;
      }
    } else {
      normalized += ch;
      map.push(i);
      inSpace = false;
    }
  }
  if (normalized.endsWith(' ')) {
    normalized = normalized.slice(0, -1);
    map.pop();
  }
  return { normalized, map };
}

export function locateTextAnchor(haystack, anchor) {
  if (typeof haystack !== 'string' || !haystack || !anchor) return null;
  const exact = typeof anchor.exact === 'string' ? anchor.exact : '';
  if (!exact) return null;

  const prefix = typeof anchor.prefix === 'string' ? anchor.prefix : '';
  const suffix = typeof anchor.suffix === 'string' ? anchor.suffix : '';

  const occurrences = [];
  let cursor = 0;
  while (cursor <= haystack.length - exact.length) {
    const idx = haystack.indexOf(exact, cursor);
    if (idx === -1) break;
    occurrences.push(idx);
    cursor = idx + 1;
    if (occurrences.length >= 64) break;
  }

  if (occurrences.length === 1) {
    const start = occurrences[0];
    return {
      start,
      end: start + exact.length,
      strategy: prefix || suffix ? 'exact-context' : 'exact',
    };
  }

  if (occurrences.length > 1) {
    let bestIdx = occurrences[0];
    let bestScore = -1;
    for (const idx of occurrences) {
      const before = haystack.slice(Math.max(0, idx - MAX_ANCHOR_CONTEXT), idx);
      const after = haystack.slice(idx + exact.length, idx + exact.length + MAX_ANCHOR_CONTEXT);
      const score = suffixMatchScore(before, prefix) + prefixMatchScore(after, suffix);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
    return {
      start: bestIdx,
      end: bestIdx + exact.length,
      strategy: bestScore > 0 ? 'exact-context' : 'exact',
    };
  }

  const normNeedle = normalizeWhitespace(exact);
  if (!normNeedle) return null;
  const { normalized, map } = buildNormalizedIndexMap(haystack);
  const normIdx = normalized.indexOf(normNeedle);
  if (normIdx === -1) return null;
  const start = map[normIdx];
  const lastNormIdx = normIdx + normNeedle.length - 1;
  const end = (map[lastNormIdx] ?? start) + 1;
  return { start, end, strategy: 'normalized' };
}
