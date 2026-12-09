import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';

import {
  buildVisualAnnotationLabel,
  buildVisualSelectedTextFallback,
  classifyVisualDocumentKind,
  formatVisualLocationLine,
  groupVisualAnnotationsForImageExport,
  normalizeVisualMeta,
} from '../src/shared/visual-annotation.js';
import {
  formatAttachedAnnotationsForSend,
  matchAttachedAnnotationsBlock,
} from '../src/shared/review-formatter.js';
import { SideStore } from '../src/host/side-store.js';
import {
  buildHtmlProbeScript,
  injectHtmlProbeIntoSource,
  parseSessionFileResourceAddress,
} from '../src/client/html-preview.js';
import { SideClientController } from '../src/client/api-client.js';

test('visual document classification and metadata normalization handle PPT, PDF, Image, and HTML cleanly', () => {
  assert.equal(classifyVisualDocumentKind('/tmp/deck.pptx'), 'pdf');
  assert.equal(classifyVisualDocumentKind('/tmp/report.PDF'), 'pdf');
  assert.equal(classifyVisualDocumentKind('/tmp/doc.docx'), 'pdf');
  assert.equal(classifyVisualDocumentKind('/tmp/banner.webp'), 'image');
  assert.equal(classifyVisualDocumentKind('/tmp/page.html'), 'html');
  assert.equal(classifyVisualDocumentKind('/tmp/script.js'), null);

  const norm = normalizeVisualMeta({
    kind: 'pdf',
    filePath: '/Users/demo/slides.pptx',
    page: 2,
    mode: 'region',
    rect: { x: -0.2, y: 0.24, w: 0.3, h: 1.4 },
    excerpt: '区域 1 · 标题与配色',
  });
  assert.equal(norm.fileName, 'slides.pptx');
  assert.equal(norm.page, 2);
  assert.deepEqual(norm.rect, { x: 0, y: 0.24, w: 0.3, h: 1 });
  assert.equal(norm.imageGroupKey, 'pdf:/Users/demo/slides.pptx:2');
  assert.equal(buildVisualAnnotationLabel(norm, 'zh'), 'slides.pptx · 第 2 页');
  assert.equal(buildVisualAnnotationLabel(norm, 'en'), 'slides.pptx · Page 2');
  assert.match(formatVisualLocationLine(norm, 'zh'), /第 2 页 · 区域 \(左 0%, 上 24%, 宽 30%, 高 100%\)/);

  const fallback = buildVisualSelectedTextFallback({
    kind: 'image',
    filePath: '/tmp/hero.png',
    mode: 'point',
    point: { x: 0.42, y: 0.65 },
  }, 'zh');
  assert.equal(fallback, '[图片 点 (42%, 65%)]');
});

test('groupVisualAnnotationsForImageExport merges same-page boxes with preserved global numbering', () => {
  const annotations = [
    {
      id: 'a1',
      selectedText: '普通划词',
      comment: '改一下措辞',
      anchor: { sourceKind: 'chat', label: '助手回复' },
    },
    {
      id: 'a2',
      selectedText: '标题卡片',
      comment: '字号放大',
      anchor: {
        sourceKind: 'visual-pdf',
        label: 'deck.pptx · 第 2 页',
        visual: {
          kind: 'pdf',
          filePath: '/tmp/deck.pptx',
          page: 2,
          mode: 'region',
          rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.2 },
        },
      },
    },
    {
      id: 'a3',
      selectedText: '侧边栏',
      comment: '改窄',
      anchor: {
        sourceKind: 'visual-html',
        label: 'index.html · #sidebar',
        visual: {
          kind: 'html',
          filePath: '/tmp/index.html',
          mode: 'region',
          selector: '#sidebar',
          rect: { x: 0, y: 0, w: 0.25, h: 1 },
        },
      },
    },
    {
      id: 'a4',
      selectedText: '第二张卡片',
      comment: '换成表格',
      anchor: {
        sourceKind: 'visual-pdf',
        label: 'deck.pptx · 第 2 页',
        visual: {
          kind: 'pdf',
          filePath: '/tmp/deck.pptx',
          page: 2,
          mode: 'region',
          rect: { x: 0.5, y: 0.2, w: 0.3, h: 0.4 },
        },
      },
    },
  ];

  const groups = groupVisualAnnotationsForImageExport(annotations);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].groupKey, 'pdf:/tmp/deck.pptx:2');
  assert.deepEqual(groups[0].items.map((x) => x.globalIndex), [2, 4]);
});

test('review-formatter formats visual PPT and HTML annotations and parses them back for sent pill', () => {
  const list = [
    {
      id: 'v1',
      tag: 'comment',
      selectedText: '区域 1 · 标题与配色',
      comment: '把背景改成浅蓝色',
      anchor: {
        label: 'annotation-demo.pptx · 第 2 页',
        sourceKind: 'visual-pdf',
        visual: {
          kind: 'pdf',
          filePath: '/tmp/annotation-demo.pptx',
          fileName: 'annotation-demo.pptx',
          page: 2,
          mode: 'region',
          rect: { x: 0.08, y: 0.24, w: 0.3, h: 0.58 },
          excerpt: '区域 1 · 标题与配色',
          imageGroupKey: 'pdf:/tmp/annotation-demo.pptx:2',
        },
      },
    },
    {
      id: 'v2',
      tag: 'comment',
      selectedText: 'dsh-margin 演示',
      comment: '左边栏太宽了，改成 180px',
      anchor: {
        label: 'annotation-demo.html · #demo-sidebar',
        sourceKind: 'visual-html',
        visual: {
          kind: 'html',
          filePath: '/tmp/annotation-demo.html',
          fileName: 'annotation-demo.html',
          mode: 'region',
          rect: { x: 0, y: 0, w: 0.24, h: 1 },
          selector: '#demo-sidebar',
          tag: 'aside#demo-sidebar',
          htmlSnippet: '<aside id="demo-sidebar"><h1>dsh-margin 演示</h1></aside>',
          excerpt: 'dsh-margin 演示',
        },
      },
    },
  ];

  const formatted = formatAttachedAnnotationsForSend(list, '请帮我按上面改一下', {
    locale: 'zh',
    attachedImageGroups: new Set(['pdf:/tmp/annotation-demo.pptx:2']),
  });

  assert.match(formatted, /文件位置：\/tmp\/annotation-demo\.pptx · 第 2 页/);
  assert.match(formatted, /标注图：见附带标注图（蓝框标号 #1）/);
  assert.match(formatted, /DOM 选择器：#demo-sidebar \(aside#demo-sidebar\)/);
  assert.match(formatted, /局部 HTML：`<aside id="demo-sidebar">/);

  const matched = matchAttachedAnnotationsBlock(formatted, 0);
  assert.ok(matched);
  assert.equal(matched.data.count, 2);
  assert.equal(matched.data.items.length, 2);
  assert.equal(matched.data.items[0].comment, '把背景改成浅蓝色');
  assert.match(matched.data.items[0].location, /annotation-demo\.pptx · 第 2 页/);
  assert.equal(matched.data.items[1].selector, '#demo-sidebar (aside#demo-sidebar)');
  assert.equal(matched.data.items[1].comment, '左边栏太宽了，改成 180px');
  assert.equal(matched.data.hasTrailingText, true);
});

test('SideStore persists anchor.visual metadata across reload', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dsh-margin-visual-'));
  try {
    const storePath = path.join(dir, 'store.json');
    const store1 = new SideStore({ storagePath: storePath });
    const created = await store1.addAnnotation({
      sessionId: 'sess-1',
      selectedText: '卡片 A',
      comment: '换配色',
      anchor: {
        exact: '卡片 A',
        sourceKind: 'visual-html',
        label: 'demo.html · #card-1',
        visual: {
          kind: 'html',
          filePath: '/tmp/demo.html',
          mode: 'region',
          rect: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 },
          selector: '#card-1',
          tag: 'article#card-1',
          htmlSnippet: '<article id="card-1"></article>',
        },
      },
    });
    assert.equal(created.anchor.visual.selector, '#card-1');

    const store2 = new SideStore({ storagePath: storePath });
    const bundle = await store2.getSessionBundle('sess-1');
    assert.equal(bundle.annotations.length, 1);
    assert.equal(bundle.annotations[0].anchor.visual.selector, '#card-1');
    assert.equal(bundle.annotations[0].anchor.visual.filePath, '/tmp/demo.html');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('HTML probe script compiles cleanly and resource address parser decodes session file paths', () => {
  const parsed = parseSessionFileResourceAddress('dsh-resource://file/session/sess-abc/Users/demo/my%20file.html');
  assert.deepEqual(parsed, { sessionId: 'sess-abc', path: 'Users/demo/my file.html' });
  assert.equal(parseSessionFileResourceAddress('dsh-resource://file/absolute/tmp/a.html'), null);

  const probeScript = buildHtmlProbeScript('probe-123');
  assert.doesNotThrow(() => new vm.Script(probeScript));

  const injected = injectHtmlProbeIntoSource('<!doctype html><html><body><h1>Hi</h1></body></html>', 'probe-123');
  assert.ok(injected.includes('data-dsh-margin-probe="1"'));
  assert.ok(injected.indexOf('data-dsh-margin-probe="1"') < injected.lastIndexOf('</body>'));
});

test('HTML custom marquee selection preserves docRect, matchedSelectors, and supports image export grouping', () => {
  const customHtml = normalizeVisualMeta({
    kind: 'html',
    filePath: '/tmp/report.html',
    mode: 'region',
    selectionMode: 'custom',
    rect: { x: 0.15, y: 0.2, w: 0.45, h: 0.3 },
    docRect: { x: 120.4, y: 480.2, w: 360.8, h: 210.5 },
    selector: '#card-1',
    matchedSelectors: ['#card-1', '#card-1 > h2', '#card-1 > p', '#card-1'],
    excerpt: '测试卡片 A / 标题',
    imageGroupKey: 'html:/tmp/report.html:12',
  });
  assert.equal(customHtml.selectionMode, 'custom');
  assert.deepEqual(customHtml.docRect, { x: 120.4, y: 480.2, w: 360.8, h: 210.5 });
  assert.deepEqual(customHtml.matchedSelectors, ['#card-1', '#card-1 > h2', '#card-1 > p']);
  assert.equal(buildVisualAnnotationLabel(customHtml, 'zh'), 'report.html · 自定义选框');
  assert.match(formatVisualLocationLine(customHtml, 'zh'), /自定义选框 \(左 15%, 上 20%, 宽 45%, 高 30%\)/);

  const formatted = formatAttachedAnnotationsForSend([
    {
      id: 'h-custom-1',
      tag: 'comment',
      selectedText: customHtml.excerpt,
      comment: '把这块排版间距拉大一点',
      anchor: {
        label: buildVisualAnnotationLabel(customHtml, 'zh'),
        sourceKind: 'visual-html',
        visual: customHtml,
      },
    },
  ], '', {
    locale: 'zh',
    attachedImageGroups: new Set(['html:/tmp/report.html:12']),
  });

  assert.match(formatted, /框内覆盖元素：#card-1 > h2, #card-1 > p/);
  assert.match(formatted, /框内文字：/);
  assert.match(formatted, /标注图：见附带标注图（蓝框标号 #1）/);

  const groups = groupVisualAnnotationsForImageExport([
    { id: 'h-custom-1', anchor: { visual: customHtml } },
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].groupKey, 'html:/tmp/report.html:12');
});

test('SideClientController preserves local visual metadata if legacy host drops anchor.visual and respects image toggle', async () => {
  const storage = new Map();
  globalThis.window = {
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => { storage.set(k, String(v)); },
    },
  };
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      // Simulate an older Host that strips anchor.visual
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          data: {
            id: 'ann-server-1',
            sessionId: body.sessionId,
            selectedText: body.selectedText,
            comment: body.comment,
            tag: 'comment',
            status: 'open',
            anchor: {
              exact: body.selectedText,
              prefix: '',
              suffix: '',
              sourceKind: body.anchor?.sourceKind || 'visual-pdf',
              label: body.anchor?.label || '',
            },
            createdAt: 1,
            updatedAt: 1,
          },
        }),
      };
    };

    const controller = new SideClientController({ locale: { getLocale: () => 'zh' } });
    assert.equal(controller.getAttachVisualImages(), true);
    controller.setAttachVisualImages(false);
    assert.equal(controller.getAttachVisualImages(), false);
    controller.setAttachVisualImages(true);

    const added = await controller.addAnnotation({
      sessionId: 'sess-vis',
      selectedText: '封面标题',
      comment: '字体加粗',
      anchor: {
        exact: '封面标题',
        sourceKind: 'visual-pdf',
        label: 'deck.pptx · 第 1 页',
        visual: {
          kind: 'pdf',
          filePath: '/tmp/deck.pptx',
          page: 1,
          mode: 'region',
          rect: { x: 0.1, y: 0.2, w: 0.4, h: 0.2 },
          imageGroupKey: 'pdf:/tmp/deck.pptx:1',
        },
      },
      visualThumbUrl: 'data:image/jpeg;base64,abc',
    });

    assert.equal(added.anchor.visual.page, 1);
    assert.equal(controller.getVisualThumb('ann-server-1'), 'data:image/jpeg;base64,abc');
    controller.saveVisualBaseSnapshot('pdf:/tmp/deck.pptx:1', { canvas: null, width: 100, height: 100 });
    assert.equal(controller.hasVisualImageSnapshotsForAnnotations([added]), true);
  } finally {
    globalThis.fetch = origFetch;
    delete globalThis.window;
  }
});
