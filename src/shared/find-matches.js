export function findMatchesInText(text, query, options = {}) {
  const source = typeof text === 'string' ? text : '';
  const needle = typeof query === 'string' ? query : '';
  if (!source || !needle) return [];

  const caseSensitive = Boolean(options.caseSensitive);
  const maxMatches = typeof options.maxMatches === 'number' && options.maxMatches > 0
    ? options.maxMatches
    : 2000;

  const haystack = caseSensitive ? source : source.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  const step = target.length;
  if (step === 0) return [];

  const ranges = [];
  let pos = 0;
  while (pos <= haystack.length - step && ranges.length < maxMatches) {
    const idx = haystack.indexOf(target, pos);
    if (idx === -1) break;
    ranges.push({ start: idx, end: idx + step });
    pos = idx + step;
  }
  return ranges;
}
