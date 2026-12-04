import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

let cachedDatabaseSync;

async function loadDatabaseSync() {
  if (cachedDatabaseSync !== undefined) return cachedDatabaseSync;
  try {
    const mod = await import('node:sqlite');
    cachedDatabaseSync = typeof mod?.DatabaseSync === 'function' ? mod.DatabaseSync : null;
  } catch {
    cachedDatabaseSync = null;
  }
  return cachedDatabaseSync;
}

export function resolveDefaultMem0DbPath() {
  const base = process.env.DSH_HOME && process.env.DSH_HOME.trim()
    ? process.env.DSH_HOME.trim()
    : path.join(os.homedir(), '.dsh');
  return path.join(base, 'mem0', 'memory.sqlite');
}

function collectTextFromBlocks(blocks) {
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('')
    .trim();
}

export function extractRewoundMem0Signals(events, startSeq, shadowedSeqs = []) {
  const list = Array.isArray(events) ? events : [];
  const droppedTexts = new Set();
  const explicitMemoryIds = new Set();
  const explicitMem0Contents = new Set();
  const mem0AddCallIds = new Set();

  for (const seq of Array.isArray(shadowedSeqs) ? shadowedSeqs : []) {
    const ev = list[seq];
    if (!ev || typeof ev !== 'object') continue;
    const blocks = ev.type === 'user/message' ? ev.data?.content : ev.data?.message?.content;
    const joined = collectTextFromBlocks(blocks);
    if (joined) droppedTexts.add(joined);
  }

  const from = typeof startSeq === 'number' && startSeq >= 0 ? startSeq : 0;
  for (let i = from; i < list.length; i += 1) {
    const ev = list[i];
    if (!ev || typeof ev !== 'object') continue;

    if (ev.type === 'tool/call') {
      const name = ev.data?.name || ev.data?.toolName || ev.data?.call?.name;
      const callId = ev.data?.callId || ev.data?.id || ev.data?.call?.id;
      const args = ev.data?.arguments || ev.data?.input || ev.data?.call?.arguments;
      if (name === 'mem0_add') {
        if (callId) mem0AddCallIds.add(String(callId));
        const content = typeof args === 'string'
          ? (() => { try { return JSON.parse(args)?.content; } catch { return ''; } })()
          : args?.content;
        if (typeof content === 'string' && content.trim()) {
          explicitMem0Contents.add(content.trim());
        }
      }
    } else if (ev.type === 'assistant/message') {
      const blocks = ev.data?.message?.content;
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          if (!block || typeof block !== 'object') continue;
          if ((block.type === 'tool-call' || block.type === 'tool_use') && block.name === 'mem0_add') {
            if (block.id) mem0AddCallIds.add(String(block.id));
            const content = block.arguments?.content ?? block.input?.content;
            if (typeof content === 'string' && content.trim()) {
              explicitMem0Contents.add(content.trim());
            }
          }
        }
      }
    } else if (ev.type === 'tool/result') {
      const msg = ev.data?.message || ev.data;
      const callId = ev.data?.callId || msg?.toolCallId || msg?.tool_call_id;
      const toolName = ev.data?.name || ev.data?.toolName || msg?.toolName || msg?.name;
      const isMem0Add = toolName === 'mem0_add' || (callId && mem0AddCallIds.has(String(callId)));
      if (isMem0Add) {
        const resultText = typeof msg?.content === 'string'
          ? msg.content
          : collectTextFromBlocks(msg?.content);
        const matches = resultText.match(UUID_RE) || [];
        for (const id of matches) explicitMemoryIds.add(id.toLowerCase());
      }
    }
  }

  return {
    droppedTexts: [...droppedTexts],
    explicitMemoryIds: [...explicitMemoryIds],
    explicitMem0Contents: [...explicitMem0Contents],
  };
}

function hasTextOverlap(memoryText, candidateTexts) {
  const mem = String(memoryText || '').trim();
  if (!mem || candidateTexts.length === 0) return false;
  for (const cand of candidateTexts) {
    const clean = String(cand || '').trim();
    if (!clean) continue;
    if (mem === clean || mem.includes(clean) || clean.includes(mem)) return true;
    const tokens = clean.match(/[A-Za-z0-9_-]{4,}|[\u4e00-\u9fff]{4,}/g) || [];
    for (const token of tokens) {
      if (mem.includes(token)) return true;
    }
  }
  return false;
}

export async function purgeRewoundMem0Entries({
  sessionId,
  startSeq = 0,
  startTimeMs,
  endTimeMs = Date.now(),
  events = [],
  shadowedSeqs = [],
  signals = null,
  dbPath = resolveDefaultMem0DbPath(),
} = {}) {
  // Clean no-op when dsh-mem0 is not installed or has no local SQLite store.
  if (!sessionId || typeof dbPath !== 'string' || !existsSync(dbPath)) {
    return { deletedMemories: 0, deletedRecent: 0, skipped: true };
  }
  if (typeof startTimeMs !== 'number' || !Number.isFinite(startTimeMs) || startTimeMs <= 0) {
    return { deletedMemories: 0, deletedRecent: 0, skipped: true };
  }

  const DatabaseSync = await loadDatabaseSync();
  if (!DatabaseSync) {
    return { deletedMemories: 0, deletedRecent: 0, skipped: true };
  }

  const cutoffStartIso = new Date(Math.max(0, startTimeMs - 1000)).toISOString();
  const cutoffEndIso = new Date(Math.max(startTimeMs, endTimeMs) + 2000).toISOString();
  const resolvedSignals = signals || extractRewoundMem0Signals(events, startSeq, shadowedSeqs);

  let db;
  try {
    db = new DatabaseSync(dbPath);
    db.exec('PRAGMA busy_timeout = 3000');

    let deletedMemories = 0;
    let deletedRecent = 0;

    const hasMemories = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='memories'").get();
    if (hasMemories) {
      if (resolvedSignals.explicitMemoryIds.length > 0) {
        const delById = db.prepare('DELETE FROM memories WHERE pinned = 0 AND lower(id) = ?');
        for (const id of resolvedSignals.explicitMemoryIds) {
          const r = delById.run(id.toLowerCase());
          deletedMemories += Number(r?.changes || 0);
        }
      }

      const resBySession = db.prepare(`
        DELETE FROM memories
        WHERE pinned = 0
          AND (session_id = ? OR json_extract(metadata_json, '$.session_id') = ?)
          AND created_at >= ?
          AND created_at <= ?
      `).run(sessionId, sessionId, cutoffStartIso, cutoffEndIso);
      deletedMemories += Number(resBySession?.changes || 0);

      const matchPool = [
        ...resolvedSignals.explicitMem0Contents,
        ...resolvedSignals.droppedTexts,
      ];
      if (matchPool.length > 0) {
        const unattributed = db.prepare(`
          SELECT id, text FROM memories
          WHERE pinned = 0
            AND session_id IS NULL
            AND json_extract(metadata_json, '$.session_id') IS NULL
            AND created_at >= ?
            AND created_at <= ?
        `).all(cutoffStartIso, cutoffEndIso);

        const delById = db.prepare('DELETE FROM memories WHERE id = ?');
        for (const row of unattributed) {
          if (hasTextOverlap(row.text, matchPool)) {
            const r = delById.run(row.id);
            deletedMemories += Number(r?.changes || 0);
          }
        }
      }
    }

    const hasRecent = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recent_messages'").get();
    if (hasRecent && resolvedSignals.droppedTexts.length > 0) {
      const delRecent = db.prepare(`
        DELETE FROM recent_messages
        WHERE created_at >= ?
          AND created_at <= ?
          AND trim(content) = ?
      `);
      for (const text of resolvedSignals.droppedTexts) {
        const res = delRecent.run(cutoffStartIso, cutoffEndIso, text);
        deletedRecent += Number(res?.changes || 0);
      }
    }

    return { deletedMemories, deletedRecent, skipped: false };
  } catch (error) {
    return {
      deletedMemories: 0,
      deletedRecent: 0,
      skipped: true,
      error: String(error?.message || error),
    };
  } finally {
    try { db?.close(); } catch { /* ignore */ }
  }
}
