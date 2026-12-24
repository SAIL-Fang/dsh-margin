import { locateTextAnchor } from '../shared/text-anchor.js';

const HIGHLIGHT_NAME = 'dsh-side-annotation';
const ACTIVE_HIGHLIGHT_NAME = 'dsh-side-annotation-active';

function collectTextNodes(root) {
  const nodes = [];
  if (!root || !root.ownerDocument) return nodes;
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('[data-dsh-side-ui], script, style, textarea, input, [contenteditable="true"], .katex-mathml')) {
        return NodeFilter.FILTER_REJECT;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let current = walker.nextNode();
  while (current) {
    nodes.push(current);
    current = walker.nextNode();
  }
  return nodes;
}

function buildRangeInContainer(root, anchor) {
  const nodes = collectTextNodes(root);
  if (nodes.length === 0) return null;

  let fullText = '';
  const offsets = [];
  for (const node of nodes) {
    const start = fullText.length;
    const text = node.nodeValue || '';
    fullText += text;
    offsets.push({ node, start, end: fullText.length });
  }

  const match = locateTextAnchor(fullText, anchor);
  if (!match) return null;

  let startNode = null;
  let startOffset = 0;
  let endNode = null;
  let endOffset = 0;

  for (const seg of offsets) {
    if (!startNode && match.start >= seg.start && match.start < seg.end) {
      startNode = seg.node;
      startOffset = match.start - seg.start;
    }
    if (match.end > seg.start && match.end <= seg.end) {
      endNode = seg.node;
      endOffset = match.end - seg.start;
      break;
    }
  }

  if (!startNode || !endNode) return null;
  try {
    const range = root.ownerDocument.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  } catch {
    return null;
  }
}

export function findRangeForAnnotation(annotation, options = {}) {
  if (!annotation || typeof document === 'undefined') return null;
  const anchor = annotation.anchor && annotation.anchor.exact
    ? annotation.anchor
    : { exact: annotation.selectedText, prefix: '', suffix: '', sourceKind: 'chat' };

  if (options && options.scopeRoot) {
    const scopedScroll = typeof options.scopeRoot.querySelector === 'function'
      ? options.scopeRoot.querySelector('[data-conversation-scroll]')
      : null;
    if (scopedScroll) {
      const scopedRange = buildRangeInContainer(scopedScroll, anchor);
      if (scopedRange) return scopedRange;
    }
    const directRange = buildRangeInContainer(options.scopeRoot, anchor);
    if (directRange) return directRange;
    if (options.strictScope) return null;
  }

  const preferSidebar = anchor.sourceKind === 'sidebar';
  const exactSideRoot = annotation.sessionId
    ? document.querySelector(`[data-dsh-side-session-id="${annotation.sessionId}"]`)
    : null;
  const exactSideScroll = exactSideRoot && typeof exactSideRoot.querySelector === 'function'
    ? exactSideRoot.querySelector('[data-conversation-scroll]')
    : null;
  const sidebarRoots = [...document.querySelectorAll('[data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel]')];
  const scrollRoots = [...document.querySelectorAll('[data-conversation-scroll]')];
  const interactionSources = [...document.querySelectorAll('[data-text-interaction-source]')];

  const mainScrollRoots = scrollRoots.filter((el) => !el.closest('[data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel]'));
  const sideScrollRoots = scrollRoots.filter((el) => el.closest('[data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel]'));
  const mainInteractionSources = interactionSources.filter((el) => !el.closest('[data-sidebar-chat], [data-sidebar-right-session], [data-sidebar-right-panel]'));

  const candidates = preferSidebar
    ? [exactSideScroll, exactSideRoot, ...sideScrollRoots, ...sidebarRoots, ...mainScrollRoots, ...interactionSources]
    : [...mainScrollRoots, ...mainInteractionSources, exactSideScroll, exactSideRoot, ...sideScrollRoots, ...sidebarRoots, ...interactionSources];

  const seen = new Set();
  for (const root of candidates) {
    if (!root || seen.has(root)) continue;
    seen.add(root);
    const range = buildRangeInContainer(root, anchor);
    if (range) return range;
  }
  return null;
}

export class HighlightManager {
  constructor() {
    this._activeTimer = null;
    this._supported = typeof window !== 'undefined'
      && typeof window.CSS !== 'undefined'
      && typeof window.CSS.highlights !== 'undefined'
      && typeof window.Highlight === 'function';
  }

  sync(annotations) {
    if (!this._supported) return;
    const openItems = (Array.isArray(annotations) ? annotations : [])
      .filter((item) => item && (item.status || 'open') === 'open');
    const ranges = [];
    for (const item of openItems) {
      const range = findRangeForAnnotation(item);
      if (range) ranges.push(range);
    }
    if (ranges.length === 0) {
      window.CSS.highlights.delete(HIGHLIGHT_NAME);
      return;
    }
    try {
      window.CSS.highlights.set(HIGHLIGHT_NAME, new window.Highlight(...ranges));
    } catch {
      window.CSS.highlights.delete(HIGHLIGHT_NAME);
    }
  }

  locateAndPulse(annotation) {
    const range = findRangeForAnnotation(annotation);
    if (!range) return false;
    const targetEl = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    if (targetEl && typeof targetEl.scrollIntoView === 'function') {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
    }
    if (this._supported) {
      if (this._activeTimer) clearTimeout(this._activeTimer);
      try {
        window.CSS.highlights.set(ACTIVE_HIGHLIGHT_NAME, new window.Highlight(range));
        this._activeTimer = setTimeout(() => {
          this._activeTimer = null;
          window.CSS.highlights.delete(ACTIVE_HIGHLIGHT_NAME);
        }, 2200);
      } catch {
        // Ignore highlight API error.
      }
    }
    return true;
  }

  clear() {
    if (this._activeTimer) {
      clearTimeout(this._activeTimer);
      this._activeTimer = null;
    }
    if (this._supported) {
      window.CSS.highlights.delete(HIGHLIGHT_NAME);
      window.CSS.highlights.delete(ACTIVE_HIGHLIGHT_NAME);
    }
  }
}
