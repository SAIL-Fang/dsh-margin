import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SideStore, SideStoreError } from '../src/host/side-store.js';

test('SideStore persists annotations and fork lineage across restarts and inherits parent annotations', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-store-'));
  const storagePath = path.join(dir, 'store.json');
  try {
    const store1 = new SideStore({ storagePath });
    const a1 = await store1.addAnnotation({
      sessionId: 'main-1',
      selectedText: 'export function run()',
      comment: '需要补充参数校验',
      tag: 'fix',
      anchor: { exact: 'export function run()', prefix: '// core\n', suffix: ' {', sourceKind: 'code' },
    });
    const link = await store1.linkSideChat({
      sideSessionId: 'side-1',
      parentSessionId: 'main-1',
      parentTitle: '重构主流程',
      title: '[侧边] 重构主流程 #1',
      forkAtSeq: 24,
      inheritedEventCount: 25,
      inheritedTurnCount: 4,
      forkMode: 'completed-turn',
      snippet: 'export function run()',
      annotationId: a1.id,
      cwd: '/tmp/demo',
    });
    assert.equal(link.forkAtSeq, 24);
    await store1.flush();

    // Reopen from disk in a brand new instance
    const store2 = new SideStore({ storagePath });
    const childBundle = await store2.getSessionBundle('side-1', { includeParent: true });
    assert.equal(childBundle.forkInfo?.parentSessionId, 'main-1');
    assert.equal(childBundle.forkInfo?.inheritedTurnCount, 4);
    assert.equal(childBundle.parentAnnotations.length, 1);
    assert.equal(childBundle.parentAnnotations[0].id, a1.id);
    assert.equal(childBundle.sideChats.length, 1);

    const toggled = await store2.toggleAnnotationStatus(a1.id);
    assert.equal(toggled.status, 'resolved');
    const updated = await store2.updateAnnotation({ id: a1.id, comment: '已加参数校验', tag: 'note' });
    assert.equal(updated.comment, '已加参数校验');
    assert.equal(updated.tag, 'note');

    const del = await store2.deleteAnnotation(a1.id);
    assert.equal(del.deleted, true);
    assert.equal((await store2.listAnnotations('main-1')).length, 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SideStore handles concurrent writes atomically and validates bad inputs', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-conc-'));
  const storagePath = path.join(dir, 'store.json');
  try {
    const store = new SideStore({ storagePath });
    await Promise.all(
      Array.from({ length: 15 }, (_, idx) => store.addAnnotation({
        sessionId: 'sess-conc',
        selectedText: `snippet-${idx}`,
        comment: `note-${idx}`,
        tag: 'comment',
      })),
    );
    await store.flush();

    const reloaded = new SideStore({ storagePath });
    const list = await reloaded.listAnnotations('sess-conc');
    assert.equal(list.length, 15);

    await assert.rejects(
      () => reloaded.addAnnotation({ sessionId: 'sess-conc', selectedText: '   ', comment: 'ok' }),
      (err) => err instanceof SideStoreError && err.code === 'INVALID_SELECTED_TEXT',
    );
    const emptyComment = await reloaded.addAnnotation({ sessionId: 'sess-conc', selectedText: '保留最新 30 份', comment: '' });
    assert.equal(emptyComment.comment, '');
    await assert.rejects(
      () => reloaded.updateAnnotation({ id: 'missing-id', comment: 'x' }),
      (err) => err instanceof SideStoreError && err.code === 'NOT_FOUND',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SideStore recovers gracefully from corrupt storage file', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-side-corrupt-'));
  const storagePath = path.join(dir, 'store.json');
  try {
    await writeFile(storagePath, '{not valid json', 'utf8');
    const store = new SideStore({ storagePath });
    const bundle = await store.getSessionBundle('sess-1');
    assert.deepEqual(bundle.annotations, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
