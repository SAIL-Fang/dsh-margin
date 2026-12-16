import {
  formatVisualLocationLine,
  normalizeVisualMeta,
} from './visual-annotation.js';

const TAG_LABELS = {
  zh: {
    comment: '注释',
    fix: '修改建议',
    question: '疑问',
    note: '备忘',
  },
  en: {
    comment: 'Comment',
    fix: 'Fix request',
    question: 'Question',
    note: 'Note',
  },
};

export function formatBlockquote(text) {
  const normalized = String(text ?? '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  return normalized
    .split('\n')
    .map((line) => (line.length === 0 ? '>' : `> ${line}`))
    .join('\n');
}

export function getTagLabel(tag, locale = 'zh') {
  const lang = String(locale).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  return TAG_LABELS[lang][tag] || TAG_LABELS[lang].comment;
}

export function formatSingleAnnotationPrompt(annotation, options = {}) {
  if (!annotation) return '';
  const lang = String(options.locale || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const tagLabel = getTagLabel(annotation.tag || 'comment', lang);
  const quote = formatBlockquote(annotation.selectedText || '');
  const comment = String(annotation.comment || '').trim();
  const sourceNote = annotation.anchor?.label ? ` (${annotation.anchor.label})` : '';
  const header = `[${tagLabel}]${sourceNote}`;
  const parts = [header];
  if (quote) parts.push(quote);
  if (comment) parts.push(comment);
  return parts.join('\n\n');
}

export function formatBatchReviewPrompt(annotations, options = {}) {
  const list = Array.isArray(annotations) ? annotations : [];
  const onlyOpen = options.onlyOpen !== false;
  const filtered = onlyOpen ? list.filter((item) => (item.status || 'open') === 'open') : list;
  if (filtered.length === 0) return '';

  const lang = String(options.locale || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  if (filtered.length === 1) {
    return formatSingleAnnotationPrompt(filtered[0], { locale: lang });
  }

  const intro = lang === 'zh'
    ? `以下是针对当前上下文的 ${filtered.length} 条行内注释，请逐一参考并回应：`
    : `Here are ${filtered.length} inline annotations on the current context. Please address each one:`;

  const blocks = filtered.map((item, index) => {
    const tagLabel = getTagLabel(item.tag || 'comment', lang);
    const quote = formatBlockquote(item.selectedText || '');
    const comment = String(item.comment || '').trim();
    const lines = [`### ${index + 1}. [${tagLabel}]`];
    if (quote) lines.push(quote);
    if (comment) lines.push(comment);
    return lines.join('\n\n');
  });

  return `${intro}\n\n${blocks.join('\n\n---\n\n')}`;
}

export function formatSideChatSnippetPrompt(selectedText, comment = '', options = {}) {
  const quote = formatBlockquote(selectedText);
  const note = String(comment || '').trim();
  if (!quote && !note) return '';
  if (!quote) return note;
  if (!note) {
    const lang = String(options.locale || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
    const promptHint = lang === 'zh'
      ? '请结合上下文帮我分析或解释上面这段内容：'
      : 'Based on our forked context, please explain or analyze the excerpt above:';
    return `${quote}\n\n${promptHint}`;
  }
  return `${quote}\n\n${note}`;
}

export const NOTES_BLOCK_START = '<!-- dsh-side-notes:start -->';
export const NOTES_BLOCK_END = '<!-- dsh-side-notes:end -->';

function buildCompactContextWindow(selectedText, anchor) {
  const exact = String(selectedText || '').trim();
  if (!exact || exact.length >= 32) return '';
  const prefix = typeof anchor?.prefix === 'string' ? anchor.prefix.replace(/\s+/g, ' ').trim().slice(-28) : '';
  const suffix = typeof anchor?.suffix === 'string' ? anchor.suffix.replace(/\s+/g, ' ').trim().slice(0, 28) : '';
  if (!prefix && !suffix) return '';
  return `${prefix ? `…${prefix}` : ''}【${exact}】${suffix ? `${suffix}…` : ''}`;
}

export function formatAttachedAnnotationsForSend(annotations, userText = '', options = {}) {
  const list = Array.isArray(annotations) ? annotations.filter(Boolean) : [];
  const trimmedUserText = String(userText || '').trim();
  if (list.length === 0) return trimmedUserText;

  const lang = String(options.locale || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const heading = lang === 'zh'
    ? `[附带 ${list.length} 条注释]`
    : `[Attached ${list.length} annotation${list.length === 1 ? '' : 's'}]`;

  const attachedImageGroups = options.attachedImageGroups instanceof Set
    ? options.attachedImageGroups
    : new Set(Array.isArray(options.attachedImageGroups) ? options.attachedImageGroups : []);

  const blocks = list.map((item, idx) => {
    const tag = item.tag || 'comment';
    const visual = normalizeVisualMeta(item.anchor?.visual);
    const sourceLabel = item.anchor?.label ? String(item.anchor.label).trim() : '';
    const metaParts = [];
    if (tag !== 'comment') metaParts.push(getTagLabel(tag, lang));
    if (sourceLabel) metaParts.push(sourceLabel);
    const headerSuffix = metaParts.length > 0 ? ` (${metaParts.join(' · ')})` : '';
    const comment = String(item.comment || '').trim();

    if (visual) {
      const locationLine = formatVisualLocationLine(visual, lang);
      const excerptText = visual.excerpt || (item.selectedText && !item.selectedText.startsWith('[') ? item.selectedText : '');
      const quote = formatBlockquote(excerptText);
      const hasAttachedImage = Boolean(visual.imageGroupKey && attachedImageGroups.has(visual.imageGroupKey));
      const lines = [`${idx + 1}.${headerSuffix}`];
      if (lang === 'zh') {
        if (locationLine) lines.push(`文件位置：${locationLine}`);
        if (visual.selector) {
          lines.push(`DOM 选择器：${visual.selector}${visual.tag && visual.tag !== visual.selector ? ` (${visual.tag})` : ''}`);
        }
        if (Array.isArray(visual.matchedSelectors) && visual.matchedSelectors.length > 0) {
          const extras = visual.matchedSelectors.filter((s) => s !== visual.selector);
          if (extras.length > 0) {
            lines.push(`框内覆盖元素：${extras.join(', ')}`);
          }
        }
        if (quote) lines.push(`${visual.kind === 'html' && visual.selectionMode === 'element' ? '元素内容' : '框内文字'}：\n${quote}`);
        if (visual.htmlSnippet) {
          lines.push(`局部 HTML：\`${visual.htmlSnippet.replace(/\s+/g, ' ').replace(/`/g, "'").slice(0, 420)}\``);
        }
        if (hasAttachedImage) {
          lines.push(`标注图：见附带标注图（蓝框标号 #${idx + 1}）`);
        }
        if (comment) lines.push(`用户评论：${comment}`);
        return lines.join('\n');
      }

      if (locationLine) lines.push(`File location: ${locationLine}`);
      if (visual.selector) {
        lines.push(`DOM selector: ${visual.selector}${visual.tag && visual.tag !== visual.selector ? ` (${visual.tag})` : ''}`);
      }
      if (Array.isArray(visual.matchedSelectors) && visual.matchedSelectors.length > 0) {
        const extras = visual.matchedSelectors.filter((s) => s !== visual.selector);
        if (extras.length > 0) {
          lines.push(`Elements in region: ${extras.join(', ')}`);
        }
      }
      if (quote) lines.push(`${visual.kind === 'html' && visual.selectionMode === 'element' ? 'Element text' : 'Text in region'}:\n${quote}`);
      if (visual.htmlSnippet) {
        lines.push(`HTML snippet: \`${visual.htmlSnippet.replace(/\s+/g, ' ').replace(/`/g, "'").slice(0, 420)}\``);
      }
      if (hasAttachedImage) {
        lines.push(`Annotated image: see attached screenshot (blue marker #${idx + 1})`);
      }
      if (comment) lines.push(`User comment: ${comment}`);
      return lines.join('\n');
    }

    const quote = formatBlockquote(item.selectedText || '');
    const contextSnippet = buildCompactContextWindow(item.selectedText, item.anchor);

    if (lang === 'zh') {
      const lines = [`${idx + 1}.${headerSuffix}`];
      if (quote) lines.push(`所选文本：\n${quote}`);
      if (contextSnippet) lines.push(`周边上下文：${contextSnippet}`);
      if (comment) lines.push(`用户评论：${comment}`);
      return lines.join('\n');
    }

    const lines = [`${idx + 1}.${headerSuffix}`];
    if (quote) lines.push(`Selected text:\n${quote}`);
    if (contextSnippet) lines.push(`Surrounding context: ${contextSnippet}`);
    if (comment) lines.push(`User comment: ${comment}`);
    return lines.join('\n');
  });

  const payload = `${NOTES_BLOCK_START}\n${heading}\n\n${blocks.join('\n\n')}\n${NOTES_BLOCK_END}`;
  if (!trimmedUserText) return payload;
  return `${payload}\n\n${trimmedUserText}`;
}

export function parseAttachedAnnotationsBlock(blockText) {
  const raw = String(blockText || '')
    .replace(NOTES_BLOCK_START, '')
    .replace(NOTES_BLOCK_END, '')
    .trim();
  const countMatch = raw.match(/^\[(?:附带\s+(\d+)\s*条(?:行内)?注释|Attached\s+(\d+)\s+(?:inline\s+)?annotations?)\]/);
  const declaredCount = countMatch ? Number(countMatch[1] || countMatch[2] || 0) : 0;
  const body = countMatch ? raw.slice(countMatch[0].length).trim() : raw;

  const chunks = body.split(/\n\n(?=\d+\.)/);
  const items = [];
  for (const chunk of chunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const headerMatch = trimmed.match(/^(\d+)\.(?:\s*\(([^)]*)\))?\s*\n?([\s\S]*)$/);
    if (!headerMatch) continue;
    const index = Number(headerMatch[1]);
    const source = (headerMatch[2] || '').trim();
    const rest = headerMatch[3] || '';

    const quoteLines = [];
    let comment = '';
    let context = '';
    let location = '';
    let selector = '';
    let mode = '';
    for (const line of rest.split('\n')) {
      if (/^(?:所选文本|Selected text|框内文字|Text in region|元素内容|Element text)[：:]\s*$/.test(line.trim())) {
        mode = 'quote';
        continue;
      }
      if (/^(?:文件位置|File location)[：:]/.test(line)) {
        mode = 'meta';
        location = line.replace(/^(?:文件位置|File location)[：:]\s*/, '').trim();
        continue;
      }
      if (/^(?:DOM 选择器|DOM selector)[：:]/.test(line)) {
        mode = 'meta';
        selector = line.replace(/^(?:DOM 选择器|DOM selector)[：:]\s*/, '').trim();
        continue;
      }
      if (/^(?:局部 HTML|HTML snippet|标注图|Annotated image|框内覆盖元素|Elements in region)[：:]/.test(line)) {
        mode = 'meta';
        continue;
      }
      if (/^(?:周边上下文|Surrounding context)[：:]/.test(line)) {
        mode = 'context';
        context = line.replace(/^(?:周边上下文|Surrounding context)[：:]\s*/, '').trim();
        continue;
      }
      if (/^(?:用户评论|User comment)[：:]/.test(line)) {
        mode = 'comment';
        comment = line.replace(/^(?:用户评论|User comment)[：:]\s*/, '').trim();
        continue;
      }
      if (mode === 'quote') {
        quoteLines.push(line.replace(/^>\s?/, ''));
      } else if (mode === 'comment') {
        comment = comment ? `${comment}\n${line}` : line;
      }
    }

    const selectedText = quoteLines.join('\n').trim() || [selector, location].filter(Boolean).join(' · ');
    items.push({
      index: Number.isFinite(index) && index > 0 ? index : items.length + 1,
      source,
      selectedText,
      location,
      selector,
      context,
      comment: comment.trim(),
    });
  }

  return {
    count: items.length > 0 ? items.length : declaredCount,
    items,
  };
}

export function matchAttachedAnnotationsBlock(text, from = 0) {
  if (typeof text !== 'string' || !text) return undefined;
  const startIdx = text.indexOf(NOTES_BLOCK_START, from);
  if (startIdx !== -1) {
    const endMarkerIdx = text.indexOf(NOTES_BLOCK_END, startIdx + NOTES_BLOCK_START.length);
    if (endMarkerIdx !== -1) {
      let end = endMarkerIdx + NOTES_BLOCK_END.length;
      const hasTrailingText = text.slice(end).trim().length > 0;
      if (hasTrailingText && text.slice(end, end + 2) === '\n\n') {
        end += 2;
      } else if (hasTrailingText && text[end] === '\n') {
        end += 1;
      }
      const parsed = parseAttachedAnnotationsBlock(text.slice(startIdx, endMarkerIdx + NOTES_BLOCK_END.length));
      if (parsed.count > 0) {
        return {
          start: startIdx,
          end,
          data: {
            count: parsed.count,
            items: parsed.items,
            hasTrailingText,
          },
        };
      }
    }
  }

  // Backward-compatible recognition for already-sent messages without HTML comment delimiters.
  if (from === 0 && /^\[(?:附带\s+\d+\s*条(?:行内)?注释|Attached\s+\d+\s+(?:inline\s+)?annotations?)\]\n\n1\./.test(text)) {
    const matchCount = text.match(/^\[(?:附带\s+(\d+)\s*条(?:行内)?注释|Attached\s+(\d+)\s+(?:inline\s+)?annotations?)\]/);
    const expected = Number(matchCount?.[1] || matchCount?.[2] || 0);
    if (expected > 0) {
      const parts = text.split('\n\n');
      // parts[0] is heading, parts[1..expected] are the N annotation blocks, rest is user text.
      if (parts.length >= expected + 1) {
        const blockSlice = parts.slice(0, expected + 1).join('\n\n');
        const parsed = parseAttachedAnnotationsBlock(blockSlice);
        if (parsed.items.length === expected) {
          let end = blockSlice.length;
          const hasTrailingText = text.slice(end).trim().length > 0;
          if (hasTrailingText && text.slice(end, end + 2) === '\n\n') end += 2;
          return {
            start: 0,
            end,
            data: {
              count: parsed.count,
              items: parsed.items,
              hasTrailingText,
            },
          };
        }
      }
    }
  }

  return undefined;
}

export function rebuildAttachedAnnotationsBlock(items, locale = 'zh') {
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) return '';
  const lang = String(locale || 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const heading = lang === 'zh'
    ? `[附带 ${list.length} 条注释]`
    : `[Attached ${list.length} annotation${list.length === 1 ? '' : 's'}]`;

  const blocks = list.map((item, idx) => {
    const headerSuffix = item.source ? ` (${item.source})` : '';
    const quote = formatBlockquote(item.selectedText || '');
    const comment = String(item.comment || '').trim();
    const lines = [`${idx + 1}.${headerSuffix}`];
    if (lang === 'zh') {
      if (item.location) lines.push(`文件位置：${item.location}`);
      if (item.selector) lines.push(`DOM 选择器：${item.selector}`);
      if (quote) lines.push(`所选文本：\n${quote}`);
      if (item.context) lines.push(`周边上下文：${item.context}`);
      if (comment) lines.push(`用户评论：${comment}`);
      return lines.join('\n');
    }
    if (item.location) lines.push(`File location: ${item.location}`);
    if (item.selector) lines.push(`DOM selector: ${item.selector}`);
    if (quote) lines.push(`Selected text:\n${quote}`);
    if (item.context) lines.push(`Surrounding context: ${item.context}`);
    if (comment) lines.push(`User comment: ${comment}`);
    return lines.join('\n');
  });

  return `${NOTES_BLOCK_START}\n${heading}\n\n${blocks.join('\n\n')}\n${NOTES_BLOCK_END}`;
}

export function extractEditableNotesBlock(rawText) {
  const text = typeof rawText === 'string' ? rawText : '';
  const matched = matchAttachedAnnotationsBlock(text, 0);
  if (!matched || !matched.data || matched.data.count <= 0) {
    return { notes: null, bodyText: text };
  }
  const rawSlice = text.slice(matched.start, matched.end).replace(/\n+$/, '');
  const isZh = /\[附带\s+\d+\s*条/.test(rawSlice);
  const items = Array.isArray(matched.data.items)
    ? matched.data.items.map((item, idx) => ({
      ...item,
      key: `note-${idx}-${item.index || idx + 1}`,
    }))
    : [];
  return {
    notes: {
      count: items.length > 0 ? items.length : matched.data.count,
      items,
      rawBlock: rawSlice,
      dirty: false,
      locale: isZh ? 'zh' : 'en',
    },
    bodyText: matched.data.hasTrailingText ? text.slice(matched.end) : '',
  };
}

export function combineEditableNotesAndDraft(notesState, draftText) {
  const trimmedDraft = String(draftText || '').trim();
  if (!notesState || !Array.isArray(notesState.items) || notesState.items.length === 0) {
    return trimmedDraft;
  }
  const block = notesState.dirty
    ? rebuildAttachedAnnotationsBlock(notesState.items, notesState.locale)
    : String(notesState.rawBlock || '').trim();
  if (!block) return trimmedDraft;
  if (!trimmedDraft) return block;
  return `${block}\n\n${trimmedDraft}`;
}
