import {
  buildVisualAnnotationLabel,
  buildVisualSelectedTextFallback,
  classifyVisualDocumentKind,
  extractFileName,
  normalizeVisualMeta,
} from '../shared/visual-annotation.js';
import { resolveActiveLocaleCode } from './api-client.js';
import { HTML_PROBE_CHANNEL } from './html-preview.js';

const MAX_SNAPSHOT_EDGE = 1600;

function clamp01(v) {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function captureCanvasSnapshot(sourceCanvas) {
  if (!sourceCanvas || !sourceCanvas.width || !sourceCanvas.height) return null;
  try {
    const sw = sourceCanvas.width;
    const sh = sourceCanvas.height;
    const scale = Math.min(1, MAX_SNAPSHOT_EDGE / Math.max(sw, sh));
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));
    const off = document.createElement('canvas');
    off.width = dw;
    off.height = dh;
    const ctx2d = off.getContext('2d');
    if (!ctx2d) return null;
    ctx2d.fillStyle = '#ffffff';
    ctx2d.fillRect(0, 0, dw, dh);
    ctx2d.drawImage(sourceCanvas, 0, 0, dw, dh);
    return { canvas: off, width: dw, height: dh };
  } catch {
    return null;
  }
}

function captureImageElementSnapshot(imgEl) {
  if (!imgEl || !imgEl.complete || !imgEl.naturalWidth || !imgEl.naturalHeight) return null;
  try {
    const sw = imgEl.naturalWidth;
    const sh = imgEl.naturalHeight;
    const scale = Math.min(1, MAX_SNAPSHOT_EDGE / Math.max(sw, sh));
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));
    const off = document.createElement('canvas');
    off.width = dw;
    off.height = dh;
    const ctx2d = off.getContext('2d');
    if (!ctx2d) return null;
    ctx2d.fillStyle = '#ffffff';
    ctx2d.fillRect(0, 0, dw, dh);
    ctx2d.drawImage(imgEl, 0, 0, dw, dh);
    return { canvas: off, width: dw, height: dh };
  } catch {
    return null;
  }
}

function dataUrlToCanvasSnapshot(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string' || typeof Image !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const sw = img.naturalWidth || img.width;
        const sh = img.naturalHeight || img.height;
        if (!sw || !sh) {
          resolve(null);
          return;
        }
        const scale = Math.min(1, MAX_SNAPSHOT_EDGE / Math.max(sw, sh));
        const dw = Math.max(1, Math.round(sw * scale));
        const dh = Math.max(1, Math.round(sh * scale));
        const off = document.createElement('canvas');
        off.width = dw;
        off.height = dh;
        const ctx2d = off.getContext('2d');
        if (!ctx2d) {
          resolve(null);
          return;
        }
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, dw, dh);
        ctx2d.drawImage(img, 0, 0, dw, dh);
        resolve({ canvas: off, width: dw, height: dh });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export function renderAnnotatedGroupToCanvas(baseSnapshot, groupItems) {
  if (!baseSnapshot || !baseSnapshot.canvas || !Array.isArray(groupItems) || groupItems.length === 0) {
    return null;
  }
  const src = baseSnapshot.canvas;
  const w = src.width;
  const h = src.height;
  if (!w || !h) return null;

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx2d = out.getContext('2d');
  if (!ctx2d) return null;
  ctx2d.drawImage(src, 0, 0, w, h);

  const lineWidth = Math.max(2.5, Math.min(6, Math.round(Math.max(w, h) / 360)));
  const badgeRadius = Math.max(13, Math.min(22, Math.round(Math.max(w, h) / 68)));

  for (const entry of groupItems) {
    const visual = normalizeVisualMeta(entry.visual);
    if (!visual) continue;
    const labelNum = String(entry.globalIndex || 1);

    let badgeX;
    let badgeY;

    if (visual.mode === 'point' || (visual.rect.w < 0.008 && visual.rect.h < 0.008)) {
      const cx = visual.point.x * w;
      const cy = visual.point.y * h;
      ctx2d.save();
      ctx2d.beginPath();
      ctx2d.arc(cx, cy, badgeRadius * 1.35, 0, Math.PI * 2);
      ctx2d.fillStyle = 'rgba(37, 99, 235, 0.22)';
      ctx2d.fill();
      ctx2d.lineWidth = lineWidth;
      ctx2d.strokeStyle = '#2563eb';
      ctx2d.stroke();
      ctx2d.restore();
      badgeX = cx;
      badgeY = cy;
    } else {
      const rx = visual.rect.x * w;
      const ry = visual.rect.y * h;
      const rw = Math.max(8, visual.rect.w * w);
      const rh = Math.max(8, visual.rect.h * h);
      ctx2d.save();
      ctx2d.fillStyle = 'rgba(59, 130, 246, 0.16)';
      ctx2d.fillRect(rx, ry, rw, rh);
      ctx2d.lineWidth = lineWidth;
      ctx2d.strokeStyle = '#2563eb';
      ctx2d.strokeRect(rx, ry, rw, rh);
      ctx2d.restore();
      badgeX = Math.min(w - badgeRadius - 4, Math.max(badgeRadius + 4, rx + rw));
      badgeY = Math.min(h - badgeRadius - 4, Math.max(badgeRadius + 4, ry));
    }

    badgeX = Math.min(w - badgeRadius - 3, Math.max(badgeRadius + 3, badgeX));
    badgeY = Math.min(h - badgeRadius - 3, Math.max(badgeRadius + 3, badgeY));

    ctx2d.save();
    ctx2d.beginPath();
    ctx2d.arc(badgeX, badgeY, badgeRadius, 0, Math.PI * 2);
    ctx2d.fillStyle = '#2563eb';
    ctx2d.fill();
    ctx2d.lineWidth = Math.max(2, lineWidth * 0.75);
    ctx2d.strokeStyle = '#ffffff';
    ctx2d.stroke();
    ctx2d.fillStyle = '#ffffff';
    ctx2d.font = `700 ${Math.round(badgeRadius * 1.15)}px -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx2d.textAlign = 'center';
    ctx2d.textBaseline = 'middle';
    ctx2d.fillText(labelNum, badgeX, badgeY + 0.5);
    ctx2d.restore();
  }

  return out;
}

export function canvasToImageFile(canvas, fileName) {
  if (!canvas || typeof canvas.toBlob !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        try {
          const file = new File([blob], fileName, { type: 'image/png' });
          resolve(file);
        } catch {
          resolve(null);
        }
      }, 'image/png');
    } catch {
      resolve(null);
    }
  });
}

function createThumbDataUrl(baseSnapshot, visual) {
  if (!baseSnapshot || !baseSnapshot.canvas || !visual) return '';
  try {
    const annotated = renderAnnotatedGroupToCanvas(baseSnapshot, [{ globalIndex: 1, visual }]);
    if (!annotated) return '';
    const maxThumb = 280;
    const scale = Math.min(1, maxThumb / Math.max(annotated.width, annotated.height));
    const tw = Math.max(1, Math.round(annotated.width * scale));
    const th = Math.max(1, Math.round(annotated.height * scale));
    const thumb = document.createElement('canvas');
    thumb.width = tw;
    thumb.height = th;
    const c = thumb.getContext('2d');
    if (!c) return '';
    c.drawImage(annotated, 0, 0, tw, th);
    return thumb.toDataURL('image/jpeg', 0.78);
  } catch {
    return '';
  }
}

function extractPdfRegionText(pageEl, clientBox) {
  if (!pageEl) return '';
  const textLayer = pageEl.querySelector('[data-pdf-text]');
  if (!textLayer) return '';
  const spans = textLayer.querySelectorAll('span');
  const hits = [];
  for (const span of spans) {
    const raw = (span.textContent || '').trim();
    if (!raw) continue;
    const r = span.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const intersects = r.right >= clientBox.left && r.left <= clientBox.right
      && r.bottom >= clientBox.top && r.top <= clientBox.bottom;
    if (intersects) {
      hits.push({ text: raw, top: r.top, left: r.left });
    }
  }
  hits.sort((a, b) => (Math.abs(a.top - b.top) > 6 ? a.top - b.top : a.left - b.left));
  return hits.map((hItem) => hItem.text).join(' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
}

function findPdfPageAtBox(bodyEl, clientBox) {
  const pages = [...bodyEl.querySelectorAll('[data-pdf-page]')];
  let best = null;
  let bestArea = -1;
  const cx = (clientBox.left + clientBox.right) / 2;
  const cy = (clientBox.top + clientBox.bottom) / 2;

  for (const pageEl of pages) {
    const canvas = pageEl.querySelector('canvas');
    if (!canvas) continue;
    const r = canvas.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const ix = Math.max(0, Math.min(clientBox.right, r.right) - Math.max(clientBox.left, r.left));
    const iy = Math.max(0, Math.min(clientBox.bottom, r.bottom) - Math.max(clientBox.top, r.top));
    const area = ix * iy;
    const containsCenter = cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom;
    const score = area + (containsCenter ? 1e6 : 0);
    if (score > bestArea && (area > 0 || containsCenter)) {
      bestArea = score;
      best = {
        pageEl,
        canvas,
        rect: r,
        page: Number(pageEl.getAttribute('data-pdf-page')) || 1,
      };
    }
  }
  return best;
}

function createHtmlProbeClient(iframeEl) {
  const probeId = iframeEl?.getAttribute('data-dsh-margin-html-probe') || '';
  if (!iframeEl || !probeId || !iframeEl.contentWindow) return null;
  let seq = 0;
  const pending = new Map();

  const onMessage = (ev) => {
    const msg = ev?.data;
    if (!msg || msg.channel !== HTML_PROBE_CHANNEL || msg.probeId !== probeId) return;
    if (msg.type === 'reply' && msg.reqId && pending.has(msg.reqId)) {
      const entry = pending.get(msg.reqId);
      pending.delete(msg.reqId);
      clearTimeout(entry.timer);
      entry.resolve(msg.data);
    }
  };
  window.addEventListener('message', onMessage);

  const request = (type, payload = {}, timeoutMs = 450) => new Promise((resolve) => {
    if (!iframeEl.isConnected || !iframeEl.contentWindow) {
      resolve(null);
      return;
    }
    const reqId = `req-${++seq}`;
    const timer = window.setTimeout(() => {
      pending.delete(reqId);
      resolve(null);
    }, timeoutMs);
    pending.set(reqId, { resolve, timer });
    try {
      iframeEl.contentWindow.postMessage({
        channel: HTML_PROBE_CHANNEL,
        probeId,
        type,
        reqId,
        ...payload,
      }, '*');
    } catch {
      pending.delete(reqId);
      clearTimeout(timer);
      resolve(null);
    }
  });

  const postFireAndForget = (type, payload = {}) => {
    if (!iframeEl.isConnected || !iframeEl.contentWindow) return;
    try {
      iframeEl.contentWindow.postMessage({
        channel: HTML_PROBE_CHANNEL,
        probeId,
        type,
        ...payload,
      }, '*');
    } catch { /* ignore */ }
  };

  const dispose = () => {
    window.removeEventListener('message', onMessage);
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.resolve(null);
    }
    pending.clear();
  };

  return { probeId, request, postFireAndForget, dispose };
}

function placeCapsuleNearRect(anchorRect, boxWidth, boxHeight) {
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const pad = 12;
  const gap = 10;
  const desiredLeft = Math.min(anchorRect.right + 10, vw - boxWidth - pad);
  const left = desiredLeft >= anchorRect.left
    ? Math.max(pad, Math.min(desiredLeft, vw - boxWidth - pad))
    : Math.max(pad, Math.min((anchorRect.left + anchorRect.right - boxWidth) / 2, vw - boxWidth - pad));

  let top = anchorRect.top - boxHeight - gap;
  if (top < pad) {
    top = anchorRect.bottom + gap;
  }
  if (top + boxHeight > vh - pad) {
    top = Math.max(pad, vh - boxHeight - pad);
  }
  return { left, top };
}

export function createDocumentAnnotateAction(React, ReactDOM, { ctx, controller, translate }) {
  const h = React.createElement;

  function renderAnnotateIcon() {
    return h('svg', {
      viewBox: '0 0 18 18', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
    },
    h('path', { d: 'M3 6.2V4.5A1.5 1.5 0 0 1 4.5 3h1.7' }),
    h('path', { d: 'M11.8 3h1.7A1.5 1.5 0 0 1 15 4.5v1.7' }),
    h('path', { d: 'M3 11.8v1.7A1.5 1.5 0 0 0 4.5 15h1.7' }),
    h('path', { d: 'M9.8 9.8l4.7 1.7-2 .7-.7 2-2-4.4Z', fill: 'currentColor', stroke: 'currentColor', strokeWidth: 1.1 }));
  }

  return function DocumentAnnotateAction({ absolutePath }) {
    const docKind = React.useMemo(() => classifyVisualDocumentKind(absolutePath || ''), [absolutePath]);
    const [active, setActive] = React.useState(false);
    const [spaceHeld, setSpaceHeld] = React.useState(false);
    const [hoverTip, setHoverTip] = React.useState(false);
    const [tipRect, setTipRect] = React.useState(null);
    const [bodyEl, setBodyEl] = React.useState(null);
    const [bodyBounds, setBodyBounds] = React.useState(null);
    const [hoverBox, setHoverBox] = React.useState(null);
    const [dragBox, setDragBox] = React.useState(null);
    const [draft, setDraft] = React.useState(null);
    const [comment, setComment] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [savedMarkers, setSavedMarkers] = React.useState([]);
    const [activeMarkerMenu, setActiveMarkerMenu] = React.useState(null);
    const [tick, setTick] = React.useState(0);

    const btnRef = React.useRef(null);
    const dragRef = React.useRef(null);
    const resizeRef = React.useRef(null);
    const inputRef = React.useRef(null);
    const probeClientRef = React.useRef(null);
    const htmlViewportRef = React.useRef({ scrollX: 0, scrollY: 0, width: 1, height: 1 });
    const draftCaptureSeqRef = React.useRef(0);
    const hoverRafRef = React.useRef(null);
    const hoverPosRef = React.useRef(null);

    const getMainSessionId = React.useCallback(
      () => ctx.sidebarRight?.mounted?.getSnapshot?.() || null,
      [],
    );

    React.useEffect(() => {
      const unsubCtrl = controller.subscribe(() => setTick((v) => v + 1));
      const unsubMounted = typeof ctx.sidebarRight?.mounted?.subscribe === 'function'
        ? ctx.sidebarRight.mounted.subscribe(() => setTick((v) => v + 1))
        : () => {};
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      return () => {
        unsubCtrl();
        unsubMounted();
        unsubLocale();
      };
    }, []);

    // Locate the preview body DOM node belonging to this tab.
    React.useEffect(() => {
      if (!docKind) return undefined;
      const findBody = () => {
        const btn = btnRef.current;
        if (!btn) return null;
        let cur = btn.parentElement;
        for (let i = 0; i < 6 && cur; i += 1) {
          const found = cur.querySelector('[data-textpreview-body]');
          if (found) return found;
          cur = cur.parentElement;
        }
        return null;
      };
      const sync = () => {
        const el = findBody();
        setBodyEl((prev) => (prev === el ? prev : el));
      };
      sync();
      const timer = window.setInterval(sync, 350);
      return () => window.clearInterval(timer);
    }, [docKind, absolutePath]);

    // Track bounding box of the preview body for fixed overlay positioning.
    React.useEffect(() => {
      if (!bodyEl) {
        setBodyBounds(null);
        return undefined;
      }
      const measure = () => {
        if (!bodyEl.isConnected) {
          setBodyBounds(null);
          return;
        }
        const r = bodyEl.getBoundingClientRect();
        if (r.width <= 4 || r.height <= 4) {
          setBodyBounds(null);
          return;
        }
        setBodyBounds((prev) => (
          prev
            && Math.abs(prev.left - r.left) < 0.5
            && Math.abs(prev.top - r.top) < 0.5
            && Math.abs(prev.width - r.width) < 0.5
            && Math.abs(prev.height - r.height) < 0.5
            ? prev
            : { left: r.left, top: r.top, width: r.width, height: r.height, right: r.right, bottom: r.bottom }
        ));
      };
      measure();
      const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
      ro?.observe(bodyEl);
      window.addEventListener('resize', measure);
      document.addEventListener('scroll', measure, true);
      return () => {
        ro?.disconnect();
        window.removeEventListener('resize', measure);
        document.removeEventListener('scroll', measure, true);
      };
    }, [bodyEl]);

    // Bind HTML iframe probe client whenever an annotatable HTML iframe mounts inside bodyEl.
    React.useEffect(() => {
      if (!bodyEl || docKind !== 'html') {
        probeClientRef.current?.dispose();
        probeClientRef.current = null;
        return undefined;
      }
      let currentIframe = null;
      const attach = () => {
        const iframe = bodyEl.querySelector('iframe[data-dsh-margin-html-probe]');
        if (iframe === currentIframe) return;
        probeClientRef.current?.dispose();
        probeClientRef.current = null;
        currentIframe = iframe;
        if (iframe) {
          probeClientRef.current = createHtmlProbeClient(iframe);
        }
      };
      attach();
      const mo = typeof MutationObserver === 'function' ? new MutationObserver(attach) : null;
      mo?.observe(bodyEl, { childList: true, subtree: true });
      const onViewportMsg = (ev) => {
        const msg = ev?.data;
        if (msg && msg.channel === HTML_PROBE_CHANNEL && msg.probeId === probeClientRef.current?.probeId && (msg.type === 'viewport' || msg.type === 'ready')) {
          if (msg.viewport && typeof msg.viewport === 'object') {
            htmlViewportRef.current = {
              scrollX: Number(msg.viewport.scrollX) || 0,
              scrollY: Number(msg.viewport.scrollY) || 0,
              width: Number(msg.viewport.width) || 1,
              height: Number(msg.viewport.height) || 1,
            };
          }
          setTick((v) => v + 1);
        }
      };
      window.addEventListener('message', onViewportMsg);
      return () => {
        mo?.disconnect();
        window.removeEventListener('message', onViewportMsg);
        probeClientRef.current?.dispose();
        probeClientRef.current = null;
      };
    }, [bodyEl, docKind]);

    // Spacebar hold to temporarily pass pointer events through, Escape to cancel/exit.
    React.useEffect(() => {
      if (!active) {
        setSpaceHeld(false);
        return undefined;
      }
      const isTypingTarget = (target) => {
        const el = target instanceof Element ? target : null;
        return Boolean(el && el.closest('input, textarea, [contenteditable="true"], select'));
      };
      const onKeyDown = (event) => {
        if (event.key === 'Escape') {
          if (draft) {
            event.preventDefault();
            setDraft(null);
            setComment('');
            setError('');
            return;
          }
          event.preventDefault();
          setActive(false);
          setHoverBox(null);
          setDragBox(null);
          return;
        }
        if (event.code === 'Space' && !isTypingTarget(event.target)) {
          event.preventDefault();
          setSpaceHeld(true);
        }
      };
      const onKeyUp = (event) => {
        if (event.code === 'Space') {
          setSpaceHeld(false);
        }
      };
      const onBlur = () => { setSpaceHeld(false); };
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('keyup', onKeyUp, true);
      window.addEventListener('blur', onBlur);
      return () => {
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('keyup', onKeyUp, true);
        window.removeEventListener('blur', onBlur);
      };
    }, [active, draft]);

    React.useEffect(() => {
      if (draft && inputRef.current) {
        window.requestAnimationFrame(() => {
          inputRef.current?.focus();
        });
      }
    }, [draft]);

    // Compute visible markers for open visual annotations belonging to this file.
    React.useEffect(() => {
      void tick;
      if (!bodyEl || !bodyBounds || !absolutePath) {
        setSavedMarkers([]);
        return undefined;
      }
      const sid = getMainSessionId();
      if (!sid) {
        setSavedMarkers([]);
        return undefined;
      }
      const pending = controller.getPendingComposerAnnotations(sid);
      const matching = [];
      for (let i = 0; i < pending.length; i += 1) {
        const item = pending[i];
        const visual = normalizeVisualMeta(item?.anchor?.visual);
        if (!visual || visual.filePath !== absolutePath) continue;
        matching.push({ item, visual, globalIndex: i + 1 });
      }
      if (matching.length === 0) {
        setSavedMarkers([]);
        return undefined;
      }

      let cancelled = false;
      const computeMarkers = async () => {
        const next = [];
        if (docKind === 'pdf') {
          for (const entry of matching) {
            const pageEl = bodyEl.querySelector(`[data-pdf-page="${entry.visual.page || 1}"]`);
            const canvas = pageEl?.querySelector('canvas');
            if (!canvas) continue;
            const cr = canvas.getBoundingClientRect();
            if (cr.width <= 0 || cr.height <= 0) continue;
            const x = cr.left + entry.visual.rect.x * cr.width;
            const y = cr.top + entry.visual.rect.y * cr.height;
            const w = entry.visual.rect.w * cr.width;
            const h = entry.visual.rect.h * cr.height;
            const px = cr.left + entry.visual.point.x * cr.width;
            const py = cr.top + entry.visual.point.y * cr.height;
            next.push({ ...entry, screenRect: { left: x, top: y, width: w, height: h }, screenPoint: { x: px, y: py } });
          }
        } else if (docKind === 'image') {
          const img = bodyEl.querySelector('img');
          if (img) {
            const ir = img.getBoundingClientRect();
            if (ir.width > 0 && ir.height > 0) {
              for (const entry of matching) {
                const x = ir.left + entry.visual.rect.x * ir.width;
                const y = ir.top + entry.visual.rect.y * ir.height;
                const w = entry.visual.rect.w * ir.width;
                const h = entry.visual.rect.h * ir.height;
                const px = ir.left + entry.visual.point.x * ir.width;
                const py = ir.top + entry.visual.point.y * ir.height;
                next.push({ ...entry, screenRect: { left: x, top: y, width: w, height: h }, screenPoint: { x: px, y: py } });
              }
            }
          }
        } else if (docKind === 'html') {
          const iframe = bodyEl.querySelector('iframe[data-html-preview]');
          if (iframe) {
            const fr = iframe.getBoundingClientRect();
            let selectorRects = new Map();
            let vp = htmlViewportRef.current;
            const probe = probeClientRef.current;
            const elementItems = matching
              .filter((m) => m.visual.selectionMode === 'element' && m.visual.selector)
              .map((m) => ({ id: m.item.id, selector: m.visual.selector }));
            if (probe && elementItems.length > 0) {
              const res = await probe.request('querySelectors', { items: elementItems }, 350);
              if (res && Array.isArray(res.items)) {
                selectorRects = new Map(res.items.map((r) => [r.id, r.rect]));
              }
              if (res?.viewport) {
                vp = res.viewport;
                htmlViewportRef.current = vp;
              }
            } else if (probe && matching.some((m) => m.visual.docRect)) {
              const res = await probe.request('getViewport', {}, 250);
              if (res?.viewport) {
                vp = res.viewport;
                htmlViewportRef.current = vp;
              }
            }
            for (const entry of matching) {
              const liveRect = entry.visual.selectionMode === 'element' ? selectorRects.get(entry.item.id) : null;
              if (liveRect && liveRect.w > 0 && liveRect.h > 0) {
                next.push({
                  ...entry,
                  screenRect: { left: fr.left + liveRect.x, top: fr.top + liveRect.y, width: liveRect.w, height: liveRect.h },
                  screenPoint: { x: fr.left + liveRect.x + liveRect.w / 2, y: fr.top + liveRect.y + liveRect.h / 2 },
                });
              } else if (entry.visual.docRect && (entry.visual.selectionMode === 'custom' || entry.visual.selectionMode === 'point')) {
                const sx = Number(vp?.scrollX) || 0;
                const sy = Number(vp?.scrollY) || 0;
                const rx = fr.left + (entry.visual.docRect.x - sx);
                const ry = fr.top + (entry.visual.docRect.y - sy);
                const rw = entry.visual.docRect.w;
                const rh = entry.visual.docRect.h;
                next.push({
                  ...entry,
                  screenRect: { left: rx, top: ry, width: rw, height: rh },
                  screenPoint: { x: rx + rw / 2, y: ry + rh / 2 },
                });
              } else {
                const x = fr.left + entry.visual.rect.x * fr.width;
                const y = fr.top + entry.visual.rect.y * fr.height;
                const w = entry.visual.rect.w * fr.width;
                const h = entry.visual.rect.h * fr.height;
                const px = fr.left + entry.visual.point.x * fr.width;
                const py = fr.top + entry.visual.point.y * fr.height;
                next.push({ ...entry, screenRect: { left: x, top: y, width: w, height: h }, screenPoint: { x: px, y: py } });
              }
            }
          }
        }
        if (!cancelled) setSavedMarkers(next);
      };

      void computeMarkers();
      const onScroll = () => { void computeMarkers(); };
      bodyEl.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onScroll);
      return () => {
        cancelled = true;
        bodyEl.removeEventListener('scroll', onScroll, true);
        window.removeEventListener('resize', onScroll);
      };
    }, [bodyEl, bodyBounds, absolutePath, docKind, tick, getMainSessionId]);

    // Close marker popover when clicking outside.
    React.useEffect(() => {
      if (!activeMarkerMenu) return undefined;
      const onDown = (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target && target.closest('[data-dsh-side-ui="doc-marker-pop"], .dsh-side-doc-saved-pin')) return;
        setActiveMarkerMenu(null);
      };
      document.addEventListener('pointerdown', onDown, true);
      return () => document.removeEventListener('pointerdown', onDown, true);
    }, [activeMarkerMenu]);

    // Dispose pending hover RAF on unmount.
    React.useEffect(() => () => {
      if (hoverRafRef.current !== null) window.cancelAnimationFrame(hoverRafRef.current);
    }, []);

    if (!docKind || !absolutePath) return null;

    const finalizeSelection = async (clientBox, isClick, options = {}) => {
      if (!bodyEl) return;
      const keepComment = Boolean(options.keepComment);
      const lang = resolveActiveLocaleCode(ctx);
      const fileName = extractFileName(absolutePath);
      const cx = (clientBox.left + clientBox.right) / 2;
      const cy = (clientBox.top + clientBox.bottom) / 2;

      if (docKind === 'pdf') {
        const hit = findPdfPageAtBox(bodyEl, clientBox);
        if (!hit) return;
        const cr = hit.rect;
        const left = Math.max(cr.left, Math.min(cr.right, clientBox.left));
        const right = Math.max(cr.left, Math.min(cr.right, clientBox.right));
        const top = Math.max(cr.top, Math.min(cr.bottom, clientBox.top));
        const bottom = Math.max(cr.top, Math.min(cr.bottom, clientBox.bottom));
        const nx = clamp01((left - cr.left) / cr.width);
        const ny = clamp01((top - cr.top) / cr.height);
        const nw = isClick ? 0 : clamp01((right - left) / cr.width);
        const nh = isClick ? 0 : clamp01((bottom - top) / cr.height);
        const px = clamp01((cx - cr.left) / cr.width);
        const py = clamp01((cy - cr.top) / cr.height);
        const excerpt = extractPdfRegionText(hit.pageEl, isClick
          ? { left: cx - 18, right: cx + 18, top: cy - 12, bottom: cy + 12 }
          : { left, right, top, bottom });
        const imageGroupKey = `pdf:${absolutePath}:${hit.page}`;
        const snapshot = captureCanvasSnapshot(hit.canvas);
        const visual = normalizeVisualMeta({
          kind: 'pdf',
          filePath: absolutePath,
          fileName,
          page: hit.page,
          mode: isClick ? 'point' : 'region',
          selectionMode: isClick ? 'point' : 'custom',
          rect: { x: nx, y: ny, w: nw, h: nh },
          point: { x: px, y: py },
          excerpt,
          imageGroupKey,
        });
        setDraft({
          visual,
          snapshot,
          screenRect: isClick
            ? { left: cx - 10, top: cy - 10, right: cx + 10, bottom: cy + 10, width: 20, height: 20 }
            : { left, top, right, bottom, width: right - left, height: bottom - top },
          badgeLabel: buildVisualAnnotationLabel(visual, lang),
        });
        if (!keepComment) setComment('');
        setError('');
        return;
      }

      if (docKind === 'image') {
        const img = bodyEl.querySelector('img');
        if (!img) return;
        const ir = img.getBoundingClientRect();
        if (ir.width <= 0 || ir.height <= 0) return;
        const left = Math.max(ir.left, Math.min(ir.right, clientBox.left));
        const right = Math.max(ir.left, Math.min(ir.right, clientBox.right));
        const top = Math.max(ir.top, Math.min(ir.bottom, clientBox.top));
        const bottom = Math.max(ir.top, Math.min(ir.bottom, clientBox.bottom));
        const nx = clamp01((left - ir.left) / ir.width);
        const ny = clamp01((top - ir.top) / ir.height);
        const nw = isClick ? 0 : clamp01((right - left) / ir.width);
        const nh = isClick ? 0 : clamp01((bottom - top) / ir.height);
        const px = clamp01((cx - ir.left) / ir.width);
        const py = clamp01((cy - ir.top) / ir.height);
        const imageGroupKey = `image:${absolutePath}`;
        const snapshot = captureImageElementSnapshot(img);
        const visual = normalizeVisualMeta({
          kind: 'image',
          filePath: absolutePath,
          fileName,
          mode: isClick ? 'point' : 'region',
          selectionMode: isClick ? 'point' : 'custom',
          rect: { x: nx, y: ny, w: nw, h: nh },
          point: { x: px, y: py },
          imageGroupKey,
        });
        setDraft({
          visual,
          snapshot,
          screenRect: isClick
            ? { left: cx - 10, top: cy - 10, right: cx + 10, bottom: cy + 10, width: 20, height: 20 }
            : { left, top, right, bottom, width: right - left, height: bottom - top },
          badgeLabel: buildVisualAnnotationLabel(visual, lang),
        });
        if (!keepComment) setComment('');
        setError('');
        return;
      }

      if (docKind === 'html') {
        const iframe = bodyEl.querySelector('iframe[data-html-preview]');
        const fr = iframe ? iframe.getBoundingClientRect() : bodyEl.getBoundingClientRect();
        if (fr.width <= 0 || fr.height <= 0) return;
        const clampedLeft = Math.max(fr.left, Math.min(fr.right, clientBox.left));
        const clampedRight = Math.max(fr.left, Math.min(fr.right, clientBox.right));
        const clampedTop = Math.max(fr.top, Math.min(fr.bottom, clientBox.top));
        const clampedBottom = Math.max(fr.top, Math.min(fr.bottom, clientBox.bottom));
        const relLeft = clampedLeft - fr.left;
        const relTop = clampedTop - fr.top;
        const relW = Math.max(0, clampedRight - clampedLeft);
        const relH = Math.max(0, clampedBottom - clampedTop);
        const relX = Math.max(0, Math.min(fr.width, cx - fr.left));
        const relY = Math.max(0, Math.min(fr.height, cy - fr.top));

        const probe = probeClientRef.current;
        let probed = null;
        if (probe) {
          probed = isClick
            ? await probe.request('point', { x: relX, y: relY }, 500)
            : await probe.request('region', { rect: { x: relLeft, y: relTop, w: relW, h: relH } }, 600);
        }
        if (probed?.viewport) {
          htmlViewportRef.current = {
            scrollX: Number(probed.viewport.scrollX) || 0,
            scrollY: Number(probed.viewport.scrollY) || 0,
            width: Number(probed.viewport.width) || fr.width,
            height: Number(probed.viewport.height) || fr.height,
          };
        }

        const wantElementSnap = isClick && !options.forceCustom;
        const useHitElementRect = wantElementSnap && probed?.found && probed.rect && probed.rect.w > 2 && probed.rect.h > 2;
        const boxLeft = useHitElementRect ? fr.left + probed.rect.x : clampedLeft;
        const boxTop = useHitElementRect ? fr.top + probed.rect.y : clampedTop;
        const boxW = useHitElementRect ? probed.rect.w : (isClick ? 0 : relW);
        const boxH = useHitElementRect ? probed.rect.h : (isClick ? 0 : relH);
        const mode = (isClick && !useHitElementRect) ? 'point' : 'region';
        const selectionMode = useHitElementRect ? 'element' : (mode === 'point' ? 'point' : 'custom');

        const scrollX = Number(htmlViewportRef.current?.scrollX) || 0;
        const scrollY = Number(htmlViewportRef.current?.scrollY) || 0;
        const docRect = mode === 'point'
          ? { x: relX + scrollX, y: relY + scrollY, w: 0, h: 0 }
          : { x: (boxLeft - fr.left) + scrollX, y: (boxTop - fr.top) + scrollY, w: boxW, h: boxH };
        const scrollBucket = Math.round(scrollY / 24);
        const imageGroupKey = `html:${absolutePath}:${scrollBucket}`;

        const visual = normalizeVisualMeta({
          kind: 'html',
          filePath: absolutePath,
          fileName,
          mode,
          selectionMode,
          rect: {
            x: clamp01((boxLeft - fr.left) / fr.width),
            y: clamp01((boxTop - fr.top) / fr.height),
            w: clamp01(boxW / fr.width),
            h: clamp01(boxH / fr.height),
          },
          point: {
            x: clamp01(relX / fr.width),
            y: clamp01(relY / fr.height),
          },
          docRect,
          selector: probed?.selector || '',
          tag: probed?.tag || '',
          matchedSelectors: Array.isArray(probed?.matchedSelectors) ? probed.matchedSelectors : [],
          htmlSnippet: probed?.htmlSnippet || '',
          excerpt: probed?.text || '',
          imageGroupKey,
        });

        const captureSeq = ++draftCaptureSeqRef.current;
        setDraft({
          captureSeq,
          visual,
          snapshot: null,
          screenRect: mode === 'point'
            ? { left: cx - 10, top: cy - 10, right: cx + 10, bottom: cy + 10, width: 20, height: 20 }
            : { left: boxLeft, top: boxTop, right: boxLeft + boxW, bottom: boxTop + boxH, width: boxW, height: boxH },
          badgeLabel: buildVisualAnnotationLabel(visual, lang),
        });
        if (!keepComment) setComment('');
        setError('');

        // Best-effort silent viewport screenshot for local HTML so AI can see the exact marquee too.
        if (probe) {
          void probe.request('captureViewport', {}, 900).then(async (cap) => {
            if (!cap?.ok || !cap.dataUrl) return;
            const snap = await dataUrlToCanvasSnapshot(cap.dataUrl);
            if (!snap) return;
            controller.saveVisualBaseSnapshot(imageGroupKey, snap);
            setDraft((prev) => (prev && prev.captureSeq === captureSeq ? { ...prev, snapshot: snap } : prev));
          }).catch(() => {});
        }
      }
    };

    const handleResizeHandleDown = (corner, e) => {
      if (e.button !== 0 || !draft || draft.visual.mode === 'point') return;
      e.preventDefault();
      e.stopPropagation();
      resizeRef.current = {
        corner,
        origin: { ...draft.screenRect },
        current: { ...draft.screenRect },
      };
      const onMove = (moveEvent) => {
        const st = resizeRef.current;
        if (!st || !bodyBounds) return;
        const mx = Math.max(bodyBounds.left, Math.min(bodyBounds.right, moveEvent.clientX));
        const my = Math.max(bodyBounds.top, Math.min(bodyBounds.bottom, moveEvent.clientY));
        let { left, top, right, bottom } = st.origin;
        if (st.corner.includes('w')) left = Math.min(mx, right - 12);
        if (st.corner.includes('e')) right = Math.max(mx, left + 12);
        if (st.corner.includes('n')) top = Math.min(my, bottom - 12);
        if (st.corner.includes('s')) bottom = Math.max(my, top + 12);
        const nextRect = { left, top, right, bottom, width: right - left, height: bottom - top };
        st.current = nextRect;
        setDraft((prev) => (prev ? { ...prev, screenRect: nextRect } : prev));
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        const st = resizeRef.current;
        resizeRef.current = null;
        if (st?.current) {
          void finalizeSelection(st.current, false, { keepComment: true, forceCustom: true });
        }
      };
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
    };

    const handleOverlayPointerDown = (e) => {
      if (e.button !== 0 || spaceHeld) return;
      const targetEl = e.target instanceof Element ? e.target : null;
      if (targetEl && targetEl.closest('[data-dsh-side-ui="doc-resize-handle"]')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setActiveMarkerMenu(null);
      setDraft(null);
      setError('');
      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        curX: e.clientX,
        curY: e.clientY,
        moved: false,
      };
      try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* ignore */ }
    };

    const handleOverlayPointerMove = (e) => {
      if (dragRef.current) {
        dragRef.current.curX = e.clientX;
        dragRef.current.curY = e.clientY;
        const dx = Math.abs(e.clientX - dragRef.current.startX);
        const dy = Math.abs(e.clientY - dragRef.current.startY);
        if (dx >= 6 || dy >= 6) {
          dragRef.current.moved = true;
          const left = Math.min(dragRef.current.startX, e.clientX);
          const top = Math.min(dragRef.current.startY, e.clientY);
          const width = Math.abs(e.clientX - dragRef.current.startX);
          const height = Math.abs(e.clientY - dragRef.current.startY);
          setDragBox({ left, top, width, height, right: left + width, bottom: top + height });
          setHoverBox(null);
        }
        return;
      }

      if (docKind !== 'html' || !probeClientRef.current || !bodyEl || spaceHeld) {
        if (hoverBox) setHoverBox(null);
        return;
      }
      hoverPosRef.current = { clientX: e.clientX, clientY: e.clientY };
      if (hoverRafRef.current !== null) return;
      hoverRafRef.current = window.requestAnimationFrame(async () => {
        hoverRafRef.current = null;
        const pos = hoverPosRef.current;
        const iframe = bodyEl.querySelector('iframe[data-dsh-margin-html-probe]');
        const probe = probeClientRef.current;
        if (!pos || !iframe || !probe || dragRef.current) return;
        const fr = iframe.getBoundingClientRect();
        const rx = pos.clientX - fr.left;
        const ry = pos.clientY - fr.top;
        if (rx < 0 || ry < 0 || rx > fr.width || ry > fr.height) {
          setHoverBox(null);
          return;
        }
        const hit = await probe.request('hover', { x: rx, y: ry }, 220);
        if (hit && hit.found && hit.rect && hit.rect.w > 2 && hit.rect.h > 2) {
          setHoverBox({
            left: fr.left + hit.rect.x,
            top: fr.top + hit.rect.y,
            width: hit.rect.w,
            height: hit.rect.h,
            label: hit.tag || hit.selector || '',
          });
        } else {
          setHoverBox(null);
        }
      });
    };

    const handleOverlayPointerUp = (e) => {
      if (!dragRef.current) return;
      const state = dragRef.current;
      dragRef.current = null;
      setDragBox(null);
      try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch { /* ignore */ }

      const left = Math.min(state.startX, e.clientX);
      const top = Math.min(state.startY, e.clientY);
      const right = Math.max(state.startX, e.clientX);
      const bottom = Math.max(state.startY, e.clientY);
      const isClick = !state.moved;
      void finalizeSelection({ left, top, right, bottom }, isClick);
    };

    const handleOverlayWheel = (e) => {
      if (!bodyEl) return;
      if (docKind === 'html' && probeClientRef.current) {
        probeClientRef.current.postFireAndForget('wheel', { deltaX: e.deltaX, deltaY: e.deltaY });
        return;
      }
      // Forward wheel scrolling directly to the underlying preview scroll container.
      const scrollTarget = bodyEl.querySelector('[data-pdf-preview]')?.parentElement || bodyEl;
      if (scrollTarget) {
        scrollTarget.scrollTop += e.deltaY;
        scrollTarget.scrollLeft += e.deltaX;
      }
    };

    const handleSaveDraft = async () => {
      if (!draft || busy) return;
      const sid = getMainSessionId();
      if (!sid) {
        setError(translate('annotations.composerUnavailable'));
        return;
      }
      const lang = resolveActiveLocaleCode(ctx);
      setBusy(true);
      setError('');
      try {
        const visual = draft.visual;
        const label = buildVisualAnnotationLabel(visual, lang);
        const selectedText = buildVisualSelectedTextFallback(visual, lang);
        const anchor = {
          exact: selectedText,
          prefix: '',
          suffix: '',
          sourceKind: `visual-${visual.kind}`,
          label,
          visual,
        };
        const snapshot = draft.snapshot
          || (visual.imageGroupKey && typeof controller.getVisualBaseSnapshot === 'function'
            ? controller.getVisualBaseSnapshot(visual.imageGroupKey)
            : null);
        const thumbUrl = snapshot ? createThumbDataUrl(snapshot, visual) : '';
        if (snapshot && visual.imageGroupKey) {
          controller.saveVisualBaseSnapshot(visual.imageGroupKey, snapshot);
        }
        await controller.addAnnotation({
          sessionId: sid,
          selectedText,
          comment: comment.trim(),
          tag: 'comment',
          anchor,
          visualThumbUrl: thumbUrl,
        });
        setDraft(null);
        setComment('');
      } catch (err) {
        setError(String(err?.message || err));
      } finally {
        setBusy(false);
      }
    };

    const measureTip = () => {
      if (!btnRef.current) return;
      const r = btnRef.current.getBoundingClientRect();
      setTipRect({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width });
    };

    const renderPortal = (node) => {
      if (!node) return null;
      if (ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined') {
        return ReactDOM.createPortal(node, document.body);
      }
      return node;
    };

    const isHtmlWithoutProbe = docKind === 'html' && active && bodyEl && !bodyEl.querySelector('iframe[data-dsh-margin-html-probe]');

    const overlayElements = bodyBounds
      ? h(React.Fragment, null,
        // Saved markers layer (clipped to preview body bounds)
        savedMarkers.length > 0
          ? h('div', {
            className: 'dsh-side-doc-markers-clip',
            'data-dsh-side-ui': 'doc-markers-clip',
            style: {
              left: `${bodyBounds.left}px`,
              top: `${bodyBounds.top}px`,
              width: `${bodyBounds.width}px`,
              height: `${bodyBounds.height}px`,
            },
          },
          savedMarkers.map((m) => {
            const relLeft = m.screenRect.left - bodyBounds.left;
            const relTop = m.screenRect.top - bodyBounds.top;
            const isPoint = m.visual.mode === 'point' || (m.screenRect.width < 6 && m.screenRect.height < 6);
            const pinX = isPoint ? (m.screenPoint.x - bodyBounds.left) : (relLeft + m.screenRect.width);
            const pinY = isPoint ? (m.screenPoint.y - bodyBounds.top) : relTop;
            return h(React.Fragment, { key: m.item.id },
              !isPoint
                ? h('div', {
                  className: 'dsh-side-doc-saved-box',
                  style: {
                    left: `${relLeft}px`,
                    top: `${relTop}px`,
                    width: `${Math.max(8, m.screenRect.width)}px`,
                    height: `${Math.max(8, m.screenRect.height)}px`,
                  },
                })
                : null,
              h('button', {
                type: 'button',
                className: 'dsh-side-doc-saved-pin',
                title: m.item.comment || m.item.selectedText,
                style: {
                  left: `${pinX}px`,
                  top: `${pinY}px`,
                },
                onClick: (e) => {
                  e.stopPropagation();
                  setActiveMarkerMenu((prev) => (prev?.id === m.item.id ? null : {
                    id: m.item.id,
                    item: m.item,
                    left: Math.min((window.innerWidth || 1024) - 280, Math.max(12, bodyBounds.left + pinX - 10)),
                    top: Math.min((window.innerHeight || 768) - 120, Math.max(12, bodyBounds.top + pinY + 14)),
                  }));
                },
              }, String(m.globalIndex)));
          }))
          : null,

        // Active transparent tracing paper overlay
        active
          ? h('div', {
            className: `dsh-side-doc-overlay${spaceHeld ? ' dsh-side-doc-overlay--passthrough' : ''}`,
            'data-dsh-side-ui': 'doc-annotate-overlay',
            style: {
              left: `${bodyBounds.left}px`,
              top: `${bodyBounds.top}px`,
              width: `${bodyBounds.width}px`,
              height: `${bodyBounds.height}px`,
            },
            onPointerDown: handleOverlayPointerDown,
            onPointerMove: handleOverlayPointerMove,
            onPointerUp: handleOverlayPointerUp,
            onPointerLeave: () => { if (!dragRef.current) setHoverBox(null); },
            onWheel: handleOverlayWheel,
          },
          h('div', { className: 'dsh-side-doc-banner' },
            spaceHeld
              ? translate('docAnnotate.spaceHeldBanner')
              : (isHtmlWithoutProbe
                ? translate('docAnnotate.switchToAnnotatableHtmlHint')
                : (docKind === 'html'
                  ? translate('docAnnotate.htmlUnifiedBanner')
                  : translate('docAnnotate.activeBanner')))),
          hoverBox && !dragBox && !draft
            ? h('div', {
              className: 'dsh-side-doc-hover-box',
              style: {
                left: `${hoverBox.left - bodyBounds.left}px`,
                top: `${hoverBox.top - bodyBounds.top}px`,
                width: `${hoverBox.width}px`,
                height: `${hoverBox.height}px`,
              },
            },
            hoverBox.label ? h('span', { className: 'dsh-side-doc-hover-tag' }, hoverBox.label) : null)
            : null,
          dragBox
            ? h('div', {
              className: 'dsh-side-doc-selection-box dsh-side-doc-selection-box--dim',
              style: {
                left: `${dragBox.left - bodyBounds.left}px`,
                top: `${dragBox.top - bodyBounds.top}px`,
                width: `${dragBox.width}px`,
                height: `${dragBox.height}px`,
              },
            },
            h('span', { className: 'dsh-side-doc-size-badge' }, `${Math.round(dragBox.width)} × ${Math.round(dragBox.height)}`))
            : null,
          draft
            ? (draft.visual.mode === 'point'
              ? h('div', {
                className: 'dsh-side-doc-draft-point',
                style: {
                  left: `${(draft.screenRect.left + draft.screenRect.right) / 2 - bodyBounds.left}px`,
                  top: `${(draft.screenRect.top + draft.screenRect.bottom) / 2 - bodyBounds.top}px`,
                },
              })
              : h('div', {
                className: 'dsh-side-doc-selection-box dsh-side-doc-selection-box--draft dsh-side-doc-selection-box--dim',
                style: {
                  left: `${draft.screenRect.left - bodyBounds.left}px`,
                  top: `${draft.screenRect.top - bodyBounds.top}px`,
                  width: `${Math.max(8, draft.screenRect.width)}px`,
                  height: `${Math.max(8, draft.screenRect.height)}px`,
                },
              },
              h('span', { className: 'dsh-side-doc-size-badge' }, `${Math.round(draft.screenRect.width)} × ${Math.round(draft.screenRect.height)}`),
              h('span', { className: 'dsh-side-doc-draft-badge' }),
              ['nw', 'ne', 'sw', 'se'].map((corner) => h('span', {
                key: corner,
                className: `dsh-side-doc-resize-handle dsh-side-doc-resize-handle--${corner}`,
                'data-dsh-side-ui': 'doc-resize-handle',
                onPointerDown: (ev) => handleResizeHandleDown(corner, ev),
              }))))
            : null)
          : null,

        // Codex-style comment capsule after picking a point or drawing a box
        draft
          ? (() => {
            const capsuleW = Math.min(390, (window.innerWidth || 1024) - 24);
            const pos = placeCapsuleNearRect(draft.screenRect, capsuleW, 54);
            return h('div', {
              className: 'dsh-side-capsule dsh-side-doc-capsule',
              'data-dsh-side-ui': 'doc-annotate-capsule',
              role: 'dialog',
              style: { left: `${pos.left}px`, top: `${pos.top}px`, width: `${capsuleW}px` },
              onPointerDown: (e) => { e.stopPropagation(); },
            },
            draft.badgeLabel
              ? h('span', { className: 'dsh-side-doc-capsule-tag', title: draft.badgeLabel }, draft.badgeLabel)
              : null,
            h('input', {
              ref: inputRef,
              type: 'text',
              className: 'dsh-side-capsule-input',
              value: comment,
              placeholder: translate('docAnnotate.placeholder'),
              onChange: (e) => {
                setComment(e.target.value);
                if (error) setError('');
              },
              onKeyDown: (e) => {
                if (e.isComposing || e.nativeEvent?.isComposing) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSaveDraft();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setDraft(null);
                  setComment('');
                  setError('');
                }
              },
            }),
            h('button', {
              type: 'button',
              className: 'dsh-side-capsule-submit',
              title: translate('popover.save'),
              'aria-label': translate('popover.save'),
              disabled: busy,
              onClick: () => { void handleSaveDraft(); },
            },
            h('svg', {
              viewBox: '0 0 18 18', width: 18, height: 18, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
            },
            h('path', { d: 'M4 9.5L7.5 13L14 5.5' }))));
          })()
          : null,

        // Marker popover when clicking a saved blue number pin
        activeMarkerMenu
          ? h('div', {
            className: 'dsh-side-doc-marker-pop',
            'data-dsh-side-ui': 'doc-marker-pop',
            style: { left: `${activeMarkerMenu.left}px`, top: `${activeMarkerMenu.top}px` },
            onPointerDown: (e) => { e.stopPropagation(); },
          },
          h('div', { className: 'dsh-side-doc-marker-pop-head' },
            h('span', { className: 'dsh-side-doc-marker-pop-src' }, activeMarkerMenu.item.anchor?.label || ''),
            h('button', {
              type: 'button',
              className: 'dsh-side-icon-btn dsh-side-icon-btn--danger',
              title: translate('annotations.delete'),
              onClick: async () => {
                const sid = getMainSessionId();
                const id = activeMarkerMenu.id;
                setActiveMarkerMenu(null);
                if (sid) await controller.deleteAnnotation({ sessionId: sid, id }).catch(() => {});
              },
            }, '×')),
          activeMarkerMenu.item.comment
            ? h('div', { className: 'dsh-side-doc-marker-pop-body' }, activeMarkerMenu.item.comment)
            : h('div', { className: 'dsh-side-doc-marker-pop-excerpt' }, activeMarkerMenu.item.selectedText))
          : null,

        // Codex-style hover tooltip under the toolbar toggle button
        hoverTip && tipRect
          ? h('div', {
            className: 'dsh-side-doc-tooltip',
            'data-dsh-side-ui': 'doc-annotate-tooltip',
            style: {
              left: `${Math.max(12, Math.min(tipRect.left - 80, (window.innerWidth || 1024) - 310))}px`,
              top: `${tipRect.bottom + 8}px`,
            },
          },
          translate('docAnnotate.tooltipPrefix'),
          h('kbd', { className: 'dsh-side-doc-kbd' }, translate('docAnnotate.spaceKey')),
          translate('docAnnotate.tooltipSuffix'))
          : null)
      : null;

    return h(React.Fragment, null,
      h('button', {
        ref: btnRef,
        type: 'button',
        className: `dsh-side-doc-annotate-btn${active ? ' dsh-side-doc-annotate-btn--active' : ''}`,
        'data-dsh-side-ui': 'doc-annotate-toggle',
        'aria-pressed': String(active),
        onMouseEnter: () => {
          measureTip();
          setHoverTip(true);
        },
        onMouseLeave: () => setHoverTip(false),
        onClick: () => {
          setHoverTip(false);
          setActiveMarkerMenu(null);
          setActive((prev) => {
            const next = !prev;
            if (!next) {
              setDraft(null);
              setHoverBox(null);
              setDragBox(null);
              setSpaceHeld(false);
            }
            return next;
          });
        },
      },
      renderAnnotateIcon(),
      h('span', null, translate('docAnnotate.button'))),
      renderPortal(overlayElements));
  };
}
