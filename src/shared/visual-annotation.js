export const HTML_ANNOTATE_PREVIEW_ID = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/html';

const PDF_LIKE_EXTENSIONS = new Set(['pdf', 'ppt', 'pptx', 'doc', 'docx']);
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'svg']);
const HTML_EXTENSIONS = new Set(['html', 'htm']);

export function extractFileExtension(filePath) {
  if (typeof filePath !== 'string') return '';
  const normalized = filePath.replace(/\\/g, '/').split(/[?#]/)[0];
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function extractFileName(filePath) {
  if (typeof filePath !== 'string') return '';
  const normalized = filePath.replace(/\\/g, '/').split(/[?#]/)[0];
  return normalized.slice(normalized.lastIndexOf('/') + 1) || normalized;
}

export function classifyVisualDocumentKind(filePath) {
  const ext = extractFileExtension(filePath);
  if (PDF_LIKE_EXTENSIONS.has(ext)) return 'pdf';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (HTML_EXTENSIONS.has(ext)) return 'html';
  return null;
}

function clampUnit(value, fallback = 0) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(1, Math.round(num * 10000) / 10000));
}

function roundPx(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 10) / 10;
}

function clipText(value, maxLen) {
  if (typeof value !== 'string') return '';
  const trimmed = value.replace(/\r\n/g, '\n').trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function normalizeVisualMeta(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = raw.kind === 'pdf' || raw.kind === 'image' || raw.kind === 'html' ? raw.kind : null;
  if (!kind) return null;

  const filePath = clipText(raw.filePath, 1024);
  const fileName = clipText(raw.fileName, 256) || extractFileName(filePath);
  const mode = raw.mode === 'point' ? 'point' : 'region';
  const selectionMode = raw.selectionMode === 'element' || raw.selectionMode === 'custom' || raw.selectionMode === 'point'
    ? raw.selectionMode
    : (mode === 'point' ? 'point' : (kind === 'html' && raw.selector ? 'element' : 'custom'));

  const rawRect = raw.rect && typeof raw.rect === 'object' ? raw.rect : {};
  const rect = {
    x: clampUnit(rawRect.x, 0),
    y: clampUnit(rawRect.y, 0),
    w: clampUnit(rawRect.w, 0),
    h: clampUnit(rawRect.h, 0),
  };
  const rawPoint = raw.point && typeof raw.point === 'object' ? raw.point : {};
  const point = {
    x: clampUnit(rawPoint.x !== undefined ? rawPoint.x : rect.x + rect.w / 2, rect.x + rect.w / 2),
    y: clampUnit(rawPoint.y !== undefined ? rawPoint.y : rect.y + rect.h / 2, rect.y + rect.h / 2),
  };

  let docRect;
  if (raw.docRect && typeof raw.docRect === 'object') {
    const dw = roundPx(raw.docRect.w);
    const dh = roundPx(raw.docRect.h);
    if (dw >= 0 && dh >= 0 && Number.isFinite(Number(raw.docRect.x)) && Number.isFinite(Number(raw.docRect.y))) {
      docRect = {
        x: roundPx(raw.docRect.x),
        y: roundPx(raw.docRect.y),
        w: dw,
        h: dh,
      };
    }
  }

  const pageNum = Number(raw.page);
  const page = Number.isSafeInteger(pageNum) && pageNum > 0 ? pageNum : undefined;
  const selector = clipText(raw.selector, 400);
  const tag = clipText(raw.tag, 160);
  const htmlSnippet = clipText(raw.htmlSnippet, 600);
  const excerpt = clipText(raw.excerpt, 1200);
  const matchedSelectors = Array.isArray(raw.matchedSelectors)
    ? [...new Set(raw.matchedSelectors.map((s) => clipText(s, 240)).filter(Boolean))].slice(0, 6)
    : [];
  const imageGroupKey = clipText(raw.imageGroupKey, 1200)
    || (kind === 'pdf' && filePath && page ? `pdf:${filePath}:${page}` : (kind === 'image' && filePath ? `image:${filePath}` : ''));

  const result = {
    kind,
    filePath,
    fileName,
    mode,
    selectionMode,
    rect,
    point,
  };
  if (docRect) result.docRect = docRect;
  if (page !== undefined) result.page = page;
  if (selector) result.selector = selector;
  if (tag) result.tag = tag;
  if (matchedSelectors.length > 0) result.matchedSelectors = matchedSelectors;
  if (htmlSnippet) result.htmlSnippet = htmlSnippet;
  if (excerpt) result.excerpt = excerpt;
  if (imageGroupKey) result.imageGroupKey = imageGroupKey;
  return result;
}

export function formatPercent(unit) {
  return `${Math.round(clampUnit(unit, 0) * 100)}%`;
}

export function buildVisualAnnotationLabel(visual, locale = 'zh') {
  const norm = normalizeVisualMeta(visual);
  if (!norm) return '';
  const isZh = String(locale).toLowerCase().startsWith('zh');
  const parts = [];
  if (norm.fileName) parts.push(norm.fileName);
  if (norm.kind === 'pdf' && norm.page) {
    parts.push(isZh ? `第 ${norm.page} 页` : `Page ${norm.page}`);
  } else if (norm.kind === 'html') {
    if (norm.selectionMode === 'custom') {
      parts.push(isZh ? '自定义选框' : 'Custom box');
    } else if (norm.selector || norm.tag) {
      parts.push((norm.selector || norm.tag).slice(0, 48));
    } else {
      parts.push(isZh ? '页面区域' : 'Page region');
    }
  } else if (norm.kind === 'image') {
    parts.push(isZh ? '图片区域' : 'Image region');
  }
  return parts.join(' · ').slice(0, 120);
}

export function buildVisualSelectedTextFallback(visual, locale = 'zh') {
  const norm = normalizeVisualMeta(visual);
  if (!norm) return '';
  if (norm.excerpt) return norm.excerpt;
  const isZh = String(locale).toLowerCase().startsWith('zh');
  if (norm.kind === 'html' && norm.selectionMode === 'element' && norm.selector) {
    return isZh ? `[HTML 元素 ${norm.selector}]` : `[HTML element ${norm.selector}]`;
  }
  const loc = norm.mode === 'point'
    ? (isZh
      ? `点 (${formatPercent(norm.point.x)}, ${formatPercent(norm.point.y)})`
      : `Point (${formatPercent(norm.point.x)}, ${formatPercent(norm.point.y)})`)
    : (isZh
      ? `区域 (${formatPercent(norm.rect.x)}, ${formatPercent(norm.rect.y)}, ${formatPercent(norm.rect.w)}×${formatPercent(norm.rect.h)})`
      : `Region (${formatPercent(norm.rect.x)}, ${formatPercent(norm.rect.y)}, ${formatPercent(norm.rect.w)}×${formatPercent(norm.rect.h)})`);
  if (norm.kind === 'pdf' && norm.page) {
    return isZh ? `[第 ${norm.page} 页 ${loc}]` : `[Page ${norm.page} ${loc}]`;
  }
  if (norm.kind === 'html') {
    return isZh ? `[HTML 自定义选框 ${loc}]` : `[HTML custom region ${loc}]`;
  }
  if (norm.kind === 'image') {
    return isZh ? `[图片 ${loc}]` : `[Image ${loc}]`;
  }
  return `[${loc}]`;
}

export function formatVisualLocationLine(visual, locale = 'zh') {
  const norm = normalizeVisualMeta(visual);
  if (!norm) return '';
  const isZh = String(locale).toLowerCase().startsWith('zh');
  const parts = [];
  if (norm.filePath) parts.push(norm.filePath);
  else if (norm.fileName) parts.push(norm.fileName);

  if (norm.kind === 'pdf' && norm.page) {
    parts.push(isZh ? `第 ${norm.page} 页` : `Page ${norm.page}`);
  }
  if (norm.mode === 'point') {
    parts.push(
      isZh
        ? `点击位置 (左 ${formatPercent(norm.point.x)}, 上 ${formatPercent(norm.point.y)})`
        : `Point (left ${formatPercent(norm.point.x)}, top ${formatPercent(norm.point.y)})`,
    );
  } else {
    const regionWord = norm.kind === 'html' && norm.selectionMode === 'custom'
      ? (isZh ? '自定义选框' : 'Custom box')
      : (isZh ? '区域' : 'Region');
    parts.push(
      isZh
        ? `${regionWord} (左 ${formatPercent(norm.rect.x)}, 上 ${formatPercent(norm.rect.y)}, 宽 ${formatPercent(norm.rect.w)}, 高 ${formatPercent(norm.rect.h)})`
        : `${regionWord} (left ${formatPercent(norm.rect.x)}, top ${formatPercent(norm.rect.y)}, width ${formatPercent(norm.rect.w)}, height ${formatPercent(norm.rect.h)})`,
    );
  }
  return parts.join(' · ');
}

export function isVisualAnnotation(annotation) {
  return Boolean(annotation?.anchor?.visual && normalizeVisualMeta(annotation.anchor.visual));
}

export function groupVisualAnnotationsForImageExport(annotations) {
  const groups = new Map();
  const list = Array.isArray(annotations) ? annotations : [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    const visual = normalizeVisualMeta(item?.anchor?.visual);
    if (!visual) continue;
    if (visual.kind !== 'pdf' && visual.kind !== 'image' && visual.kind !== 'html') continue;
    if (!visual.imageGroupKey) continue;
    let group = groups.get(visual.imageGroupKey);
    if (!group) {
      group = {
        groupKey: visual.imageGroupKey,
        kind: visual.kind,
        filePath: visual.filePath,
        fileName: visual.fileName,
        page: visual.page,
        items: [],
      };
      groups.set(visual.imageGroupKey, group);
    }
    group.items.push({
      annotationId: item.id,
      globalIndex: i + 1,
      visual,
      comment: item.comment || '',
    });
  }
  return [...groups.values()];
}
