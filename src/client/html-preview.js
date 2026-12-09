export const HTML_PROBE_CHANNEL = 'dsh-margin-html-probe';

const HTML_MAX_ASSET_BYTES = 4 * 1024 * 1024;
const HTML_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const HTML_MAX_ASSETS = 64;

export function parseSessionFileResourceAddress(address) {
  if (typeof address !== 'string' || !address.startsWith('dsh-resource://file/session/')) {
    return null;
  }
  const rest = address.slice('dsh-resource://file/session/'.length);
  const slash = rest.indexOf('/');
  if (slash <= 0) return null;
  try {
    const sessionId = decodeURIComponent(rest.slice(0, slash));
    const pathPart = rest.slice(slash + 1);
    const decodedPath = pathPart
      .split('/')
      .map((seg) => decodeURIComponent(seg))
      .join('/');
    if (!sessionId) return null;
    return { sessionId, path: decodedPath };
  } catch {
    return null;
  }
}

function isRelativeHtmlAssetRef(reference) {
  return typeof reference === 'string'
    && reference.length > 0
    && !/^(?:[a-z][a-z\d+.-]*:|[/\\#?])/iu.test(reference)
    && !reference.includes('\0');
}

function decodeUtf8Strict(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function encodeUtf8Base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function buildHtmlProbeScript(probeId) {
  const safeId = JSON.stringify(String(probeId || ''));
  const safeChannel = JSON.stringify(HTML_PROBE_CHANNEL);
  return `(function(){
if (window.__dshMarginHtmlProbeInstalled) return;
window.__dshMarginHtmlProbeInstalled = true;
var PROBE_ID = ${safeId};
var CHANNEL = ${safeChannel};

function isSimpleIdent(s) {
  return typeof s === 'string' && /^[A-Za-z_-][A-Za-z0-9_-]{0,63}$/.test(s);
}

function escCss(s) {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(s);
  return String(s).replace(/([^a-zA-Z0-9_-])/g, '\\\\$1');
}

function describeTag(el) {
  if (!el || el.nodeType !== 1) return '';
  var out = el.tagName.toLowerCase();
  if (el.id && isSimpleIdent(el.id)) out += '#' + el.id;
  if (typeof el.className === 'string' && el.className.trim()) {
    var cls = el.className.trim().split(/\\s+/).filter(isSimpleIdent).slice(0, 2);
    if (cls.length) out += '.' + cls.join('.');
  }
  return out;
}

function buildSelector(el) {
  if (!el || el.nodeType !== 1) return '';
  if (el.id && isSimpleIdent(el.id)) {
    var byId = '#' + escCss(el.id);
    try { if (document.querySelectorAll(byId).length === 1) return byId; } catch (e) {}
  }
  var parts = [];
  var cur = el;
  var depth = 0;
  while (cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 5) {
    var tag = cur.tagName.toLowerCase();
    if (cur.id && isSimpleIdent(cur.id)) {
      parts.unshift('#' + escCss(cur.id));
      break;
    }
    var seg = tag;
    if (typeof cur.className === 'string' && cur.className.trim()) {
      var cls = cur.className.trim().split(/\\s+/).filter(function(c) {
        return isSimpleIdent(c) && !/^(active|hover|focus|selected|open|closed|show|hide)$/.test(c);
      }).slice(0, 2);
      if (cls.length) seg += '.' + cls.map(escCss).join('.');
    }
    var parent = cur.parentElement;
    if (parent) {
      var sameTag = [];
      for (var i = 0; i < parent.children.length; i++) {
        if (parent.children[i].tagName === cur.tagName) sameTag.push(parent.children[i]);
      }
      if (sameTag.length > 1) {
        var idx = sameTag.indexOf(cur) + 1;
        seg += ':nth-of-type(' + idx + ')';
      }
    }
    parts.unshift(seg);
    var candidate = parts.join(' > ');
    try { if (document.querySelectorAll(candidate).length === 1) return candidate; } catch (e) {}
    cur = parent;
    depth++;
  }
  return parts.join(' > ');
}

function cleanText(raw, maxLen) {
  return String(raw || '').replace(/\\s+/g, ' ').trim().slice(0, maxLen || 600);
}

function snippetOf(el) {
  if (!el || el.nodeType !== 1) return '';
  try {
    var html = el.outerHTML || '';
    return html.replace(/\\s+/g, ' ').trim().slice(0, 500);
  } catch (e) {
    return '';
  }
}

function viewportInfo() {
  return {
    width: window.innerWidth || document.documentElement.clientWidth || 1,
    height: window.innerHeight || document.documentElement.clientHeight || 1,
    scrollX: window.scrollX || 0,
    scrollY: window.scrollY || 0,
  };
}

function rectInfo(r) {
  if (!r) return null;
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

function inspectElementAt(x, y) {
  var el = document.elementFromPoint(x, y);
  if (!el || el === document.documentElement || el === document.body) {
    return {
      found: false,
      selector: el ? el.tagName.toLowerCase() : '',
      tag: el ? el.tagName.toLowerCase() : '',
      text: '',
      htmlSnippet: '',
      rect: null,
      viewport: viewportInfo(),
    };
  }
  var r = el.getBoundingClientRect();
  return {
    found: true,
    selector: buildSelector(el),
    tag: describeTag(el),
    text: cleanText(el.innerText || el.textContent, 800),
    htmlSnippet: snippetOf(el),
    rect: rectInfo(r),
    viewport: viewportInfo(),
  };
}

function inspectRegion(box) {
  var vp = viewportInfo();
  var bx1 = box.x, by1 = box.y, bx2 = box.x + box.w, by2 = box.y + box.h;
  var boxArea = Math.max(1, box.w * box.h);
  var all = document.body ? document.body.querySelectorAll('*') : [];
  var bestEl = null;
  var bestScore = -1;
  var textPieces = [];
  var seenText = new Set();
  var matched = [];
  var seenSel = new Set();

  for (var i = 0; i < all.length && i < 2500; i++) {
    var el = all[i];
    var tagName = el.tagName;
    if (tagName === 'SCRIPT' || tagName === 'STYLE' || tagName === 'NOSCRIPT' || tagName === 'META' || tagName === 'LINK') continue;
    var r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    var ix = Math.max(0, Math.min(bx2, r.right) - Math.max(bx1, r.left));
    var iy = Math.max(0, Math.min(by2, r.bottom) - Math.max(by1, r.top));
    var inter = ix * iy;
    if (inter <= 0) continue;

    var elArea = Math.max(1, r.width * r.height);
    var union = boxArea + elArea - inter;
    var iou = inter / Math.max(1, union);
    var coverageOfEl = inter / elArea;
    if (iou > bestScore) {
      bestScore = iou;
      bestEl = el;
    }

    if (coverageOfEl >= 0.35 && matched.length < 16) {
      var sel = buildSelector(el);
      if (sel && !seenSel.has(sel)) {
        seenSel.add(sel);
        matched.push({ sel: sel, score: iou + coverageOfEl * 0.5 });
      }
    }

    if (coverageOfEl >= 0.35 && el.children.length === 0) {
      var t = cleanText(el.innerText || el.textContent, 240);
      if (t && !seenText.has(t)) {
        seenText.add(t);
        textPieces.push(t);
      }
    }
  }

  if (!bestEl) {
    bestEl = document.elementFromPoint(box.x + box.w / 2, box.y + box.h / 2);
  }
  if (textPieces.length === 0 && bestEl) {
    var fallbackT = cleanText(bestEl.innerText || bestEl.textContent, 800);
    if (fallbackT) textPieces.push(fallbackT);
  }

  matched.sort(function(a, b) { return b.score - a.score; });
  var matchedSelectors = matched.slice(0, 6).map(function(m) { return m.sel; });
  var combinedText = textPieces.join(' / ').slice(0, 1000);
  var validEl = bestEl && bestEl !== document.documentElement && bestEl !== document.body ? bestEl : null;
  var bestSel = validEl ? buildSelector(validEl) : '';
  if (bestSel && matchedSelectors.indexOf(bestSel) === -1) {
    matchedSelectors.unshift(bestSel);
    matchedSelectors = matchedSelectors.slice(0, 6);
  }
  return {
    found: Boolean(validEl || combinedText),
    selector: bestSel,
    tag: validEl ? describeTag(validEl) : '',
    matchedSelectors: matchedSelectors,
    text: combinedText,
    htmlSnippet: validEl ? snippetOf(validEl) : '',
    rect: validEl ? rectInfo(validEl.getBoundingClientRect()) : box,
    docRect: { x: box.x + vp.scrollX, y: box.y + vp.scrollY, w: box.w, h: box.h },
    viewport: vp,
  };
}

function collectCssText() {
  var chunks = [];
  try {
    var sheets = document.styleSheets || [];
    for (var i = 0; i < sheets.length; i++) {
      try {
        var rules = sheets[i].cssRules;
        if (!rules) continue;
        for (var j = 0; j < rules.length; j++) {
          var cssText = rules[j].cssText || '';
          if (cssText && cssText.indexOf('@import') === -1) chunks.push(cssText);
        }
      } catch (e) {}
    }
  } catch (e) {}
  return chunks.join('\\n');
}

function captureViewportImage(cb) {
  try {
    var vp = viewportInfo();
    var vw = Math.max(1, Math.round(vp.width));
    var vh = Math.max(1, Math.round(vp.height));
    var maxEdge = 1400;
    var scale = Math.min(window.devicePixelRatio || 1, 2, maxEdge / Math.max(vw, vh));
    var cw = Math.max(1, Math.round(vw * scale));
    var ch = Math.max(1, Math.round(vh * scale));

    var clone = document.documentElement.cloneNode(true);
    var removeList = clone.querySelectorAll('script, noscript, iframe, object, embed, link[rel="stylesheet"]');
    for (var i = 0; i < removeList.length; i++) {
      removeList[i].remove();
    }
    var imgs = clone.querySelectorAll('img');
    for (var k = 0; k < imgs.length; k++) {
      var src = imgs[k].getAttribute('src') || '';
      if (src && !/^data:/i.test(src)) {
        imgs[k].removeAttribute('src');
        imgs[k].setAttribute('style', (imgs[k].getAttribute('style') || '') + ';background:#e5e7eb;display:inline-block;');
      }
    }

    var css = collectCssText();
    var head = clone.querySelector('head');
    if (!head) {
      head = document.createElement('head');
      clone.insertBefore(head, clone.firstChild);
    }
    if (css) {
      var styleNode = document.createElement('style');
      styleNode.textContent = css;
      head.appendChild(styleNode);
    }
    var body = clone.querySelector('body');
    if (body) {
      var bodyBg = '';
      try { bodyBg = window.getComputedStyle(document.body).backgroundColor || ''; } catch (e) {}
      var prevStyle = body.getAttribute('style') || '';
      body.setAttribute('style', prevStyle + ';margin:0;transform:translate(' + (-vp.scrollX) + 'px,' + (-vp.scrollY) + 'px);transform-origin:0 0;width:' + Math.max(vw, document.documentElement.scrollWidth || vw) + 'px;' + (bodyBg && bodyBg !== 'rgba(0, 0, 0, 0)' ? 'background-color:' + bodyBg + ';' : ''));
    }

    clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
    var serialized = new XMLSerializer().serializeToString(clone);
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + vw + '" height="' + vh + '">'
      + '<foreignObject x="0" y="0" width="' + vw + '" height="' + vh + '">'
      + serialized
      + '</foreignObject></svg>';
    var dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);

    var img = new Image();
    img.onload = function() {
      try {
        var canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        var ctx2d = canvas.getContext('2d');
        if (!ctx2d) { cb({ ok: false }); return; }
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, cw, ch);
        ctx2d.drawImage(img, 0, 0, cw, ch);
        var png = canvas.toDataURL('image/png');
        cb({ ok: true, dataUrl: png, width: cw, height: ch, viewport: vp });
      } catch (err) {
        cb({ ok: false });
      }
    };
    img.onerror = function() { cb({ ok: false }); };
    img.src = dataUrl;
  } catch (err) {
    cb({ ok: false });
  }
}

function querySelectors(items) {
  var results = [];
  if (!Array.isArray(items)) return results;
  for (var i = 0; i < items.length; i++) {
    var item = items[i];
    if (!item || !item.selector) continue;
    try {
      var el = document.querySelector(item.selector);
      if (el) {
        results.push({ id: item.id, rect: rectInfo(el.getBoundingClientRect()) });
      }
    } catch (e) {}
  }
  return results;
}

window.addEventListener('message', function(ev) {
  var msg = ev && ev.data;
  if (!msg || msg.channel !== CHANNEL || msg.probeId !== PROBE_ID) return;
  if (msg.type === 'hover' || msg.type === 'point') {
    var hit = inspectElementAt(Number(msg.x) || 0, Number(msg.y) || 0);
    window.parent.postMessage({ channel: CHANNEL, probeId: PROBE_ID, type: 'reply', reqId: msg.reqId, data: hit }, '*');
  } else if (msg.type === 'region' && msg.rect) {
    var reg = inspectRegion(msg.rect);
    window.parent.postMessage({ channel: CHANNEL, probeId: PROBE_ID, type: 'reply', reqId: msg.reqId, data: reg }, '*');
  } else if (msg.type === 'querySelectors') {
    var list = querySelectors(msg.items);
    window.parent.postMessage({ channel: CHANNEL, probeId: PROBE_ID, type: 'reply', reqId: msg.reqId, data: { items: list, viewport: viewportInfo() } }, '*');
  } else if (msg.type === 'getViewport') {
    window.parent.postMessage({ channel: CHANNEL, probeId: PROBE_ID, type: 'reply', reqId: msg.reqId, data: { viewport: viewportInfo() } }, '*');
  } else if (msg.type === 'captureViewport') {
    captureViewportImage(function(res) {
      window.parent.postMessage({ channel: CHANNEL, probeId: PROBE_ID, type: 'reply', reqId: msg.reqId, data: res }, '*');
    });
  } else if (msg.type === 'wheel') {
    window.scrollBy(Number(msg.deltaX) || 0, Number(msg.deltaY) || 0);
  }
});

var scrollRaf = null;
function emitViewport() {
  if (scrollRaf !== null) return;
  scrollRaf = window.requestAnimationFrame(function() {
    scrollRaf = null;
    window.parent.postMessage({ channel: CHANNEL, probeId: PROBE_ID, type: 'viewport', viewport: viewportInfo() }, '*');
  });
}
window.addEventListener('scroll', emitViewport, { passive: true, capture: true });
window.addEventListener('resize', emitViewport, { passive: true });
window.parent.postMessage({ channel: CHANNEL, probeId: PROBE_ID, type: 'ready', viewport: viewportInfo() }, '*');
})();`;
}

export function injectHtmlProbeIntoSource(htmlSource, probeId) {
  const probeTag = `<script data-dsh-margin-probe="1">${buildHtmlProbeScript(probeId)}</script>`;
  const lower = htmlSource.toLowerCase();
  const bodyClose = lower.lastIndexOf('</body>');
  if (bodyClose !== -1) {
    return `${htmlSource.slice(0, bodyClose)}${probeTag}${htmlSource.slice(bodyClose)}`;
  }
  const htmlClose = lower.lastIndexOf('</html>');
  if (htmlClose !== -1) {
    return `${htmlSource.slice(0, htmlClose)}${probeTag}${htmlSource.slice(htmlClose)}`;
  }
  return `${htmlSource}${probeTag}`;
}

export function buildAnnotatableHtmlDocument(bundle, probeId) {
  const rawHtml = decodeUtf8Strict(bundle.data);
  const injectedHtml = injectHtmlProbeIntoSource(rawHtml, probeId);
  const payload = encodeUtf8Base64(JSON.stringify({
    html: injectedHtml,
    assets: (bundle.assets || []).map((asset) => ({
      kind: asset.kind,
      reference: asset.reference,
      text: decodeUtf8Strict(asset.data),
    })),
  }));
  return `<!doctype html><meta charset="utf-8"><script>(()=>{
const bytes=data=>Uint8Array.from(atob(data),c=>c.charCodeAt(0));
const text=data=>new TextDecoder('utf-8',{fatal:true}).decode(bytes(data));
const bundle=JSON.parse(text("${payload}"));
let html=bundle.html;
if(bundle.assets.length){
  const parsed=new DOMParser().parseFromString(html,'text/html');
  for(const asset of bundle.assets){
    const isScript=asset.kind==='script';
    const url=URL.createObjectURL(new Blob([asset.text],{type:isScript?'application/javascript':'text/css'}));
    const attr=isScript?'src':'href';
    for(const el of parsed.querySelectorAll(isScript?'script[src]':'link[rel~="stylesheet" i][href]')){
      if(el.getAttribute(attr)===asset.reference)el.setAttribute(attr,url);
    }
  }
  html='<!doctype html>'+parsed.documentElement.outerHTML;
}
document.open();document.write(html);document.close();
})()</script>`;
}

async function packAnnotatableHtml(data, readRelated, resourceAddress, addResource, signal) {
  if (signal?.aborted) throw new Error('Aborted');
  let total = data.byteLength;
  if (total > HTML_MAX_TOTAL_BYTES) throw new Error('HTML package exceeds its total byte limit');
  const htmlText = decodeUtf8Strict(data);
  const template = document.createElement('template');
  template.innerHTML = htmlText;
  const assets = [];
  if (template.content.querySelector('base[href]') !== null || typeof readRelated !== 'function') {
    return { data, assets, dependencyAddresses: [] };
  }

  const seen = new Set();
  const dependencyAddresses = [];
  for (const el of template.content.querySelectorAll('script[src],link[href]')) {
    const isScript = el.localName === 'script';
    const type = (el.getAttribute('type') || '').trim().toLowerCase();
    if (isScript && !['', 'text/javascript', 'application/javascript'].includes(type)) continue;
    if (!isScript && !(el.getAttribute('rel') || '').toLowerCase().split(/\s+/u).includes('stylesheet')) continue;
    const reference = el.getAttribute(isScript ? 'src' : 'href') || '';
    const suffixIdx = reference.search(/[?#]/u);
    const cleanPath = suffixIdx === -1 ? reference : reference.slice(0, suffixIdx);
    if (!isRelativeHtmlAssetRef(reference) || !(isScript ? /\.js$/iu : /\.css$/iu).test(cleanPath)) continue;
    const kind = isScript ? 'script' : 'stylesheet';
    const key = `${kind}:${reference}`;
    if (seen.has(key)) continue;
    if (assets.length >= HTML_MAX_ASSETS) break;
    if (signal?.aborted) throw new Error('Aborted');

    try {
      const result = await readRelated(resourceAddress, reference, signal);
      if (signal?.aborted) throw new Error('Aborted');
      if (result && result.ok && result.value?.data) {
        const assetData = result.value.data;
        if (assetData.byteLength <= HTML_MAX_ASSET_BYTES && total + assetData.byteLength <= HTML_MAX_TOTAL_BYTES) {
          decodeUtf8Strict(assetData);
          total += assetData.byteLength;
          assets.push({ kind, reference, data: assetData });
          seen.add(key);
          if (result.value.absolutePath && typeof addResource === 'function') {
            const parsed = parseSessionFileResourceAddress(resourceAddress);
            if (parsed?.sessionId) {
              const encoded = result.value.absolutePath.split('/').map((seg) => encodeURIComponent(seg).replace(/%3A/gi, ':')).join('/');
              const depAddr = `dsh-resource://file/session/${encodeURIComponent(parsed.sessionId)}/${encoded}`;
              dependencyAddresses.push(depAddr);
              addResource(depAddr);
            }
          }
        }
      }
    } catch {
      // Keep rendering the main HTML even if a single optional relative asset cannot be read.
    }
  }
  return { data, assets, dependencyAddresses };
}

export function createAnnotatableHtmlBody(React, { translate }) {
  const h = React.createElement;

  return function AnnotatableHtmlBody({
    content,
    resourceAddress,
    readRelated,
    useTabInfo,
    addResource,
    setResources,
  }) {
    const tabInfo = typeof useTabInfo === 'function' ? useTabInfo() : { tab: { id: 'html', signal: undefined } };
    const tab = tabInfo?.tab || { id: 'html', signal: undefined };
    const data = content && content.kind === 'bytes' ? content.data : null;
    const [frame, setFrame] = React.useState(null);
    const probeIdRef = React.useRef(`probe-${Math.random().toString(36).slice(2, 10)}`);

    React.useEffect(() => {
      if (!data) {
        setFrame(null);
        return undefined;
      }
      const abortCtrl = new AbortController();
      let blobUrl = null;
      const probeId = `probe-${tab.id || 'tab'}-${Math.random().toString(36).slice(2, 8)}`;
      probeIdRef.current = probeId;

      void (async () => {
        try {
          const packed = await packAnnotatableHtml(data, readRelated, resourceAddress, addResource, abortCtrl.signal);
          if (abortCtrl.signal.aborted) return;
          const docHtml = buildAnnotatableHtmlDocument(packed, probeId);
          blobUrl = URL.createObjectURL(new Blob([docHtml], { type: 'text/html' }));
          setFrame({ data, url: blobUrl, probeId, failed: false });
          if (typeof setResources === 'function') {
            setResources(packed.dependencyAddresses);
          }
        } catch {
          if (!abortCtrl.signal.aborted) {
            setFrame({ data, url: null, probeId, failed: true });
          }
        }
      })();

      return () => {
        abortCtrl.abort();
        if (blobUrl) {
          try { URL.revokeObjectURL(blobUrl); } catch { /* ignore */ }
        }
      };
    }, [data, resourceAddress, readRelated, addResource, setResources, tab.id]);

    if (!data) return null;
    if (!frame || frame.data !== data) {
      return h('div', { className: 'dsh-side-html-status' }, translate('docAnnotate.loadingHtml'));
    }
    if (frame.failed || !frame.url) {
      return h('div', { className: 'dsh-side-html-status', role: 'alert' }, translate('docAnnotate.failedHtml'));
    }
    return h('iframe', {
      key: frame.url,
      name: `dsh-sidebar-html-${tab.id || 'tab'}`,
      className: 'dsh-side-html-frame',
      src: frame.url,
      sandbox: 'allow-scripts',
      title: translate('docAnnotate.htmlPreviewTitle'),
      'data-html-preview': '',
      'data-dsh-margin-html-probe': frame.probeId,
    });
  };
}
