import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { SideStoreError } from './side-store.js';
import { extractRewoundMem0Signals, purgeRewoundMem0Entries } from './mem0-cleanup.js';
import {
  extractRewoundWorkspaceChanges,
  formatRewindWorkspaceNote,
  serializeInspectSummary,
} from './rewind-changes.js';

export const REWIND_SOURCE_KIND = 'dsh-side-rewind';
export const REWIND_WORKSPACE_NOTE_SOURCE_KIND = 'dsh-side-rewind-note';
export const REWIND_MARKER_TEXT = '[Earlier turn edited and superseded by the following message.]';

export function isRewindWorkspaceNoteMessage(message) {
  if (!message || typeof message !== 'object') return false;
  return message.source?.kind === REWIND_WORKSPACE_NOTE_SOURCE_KIND;
}

export function isRewindMarkerMessage(message) {
  if (!message || typeof message !== 'object') return false;
  if (isRewindWorkspaceNoteMessage(message)) return false;
  if (message.source?.kind === REWIND_SOURCE_KIND) return true;
  if (message.role === 'user' && Array.isArray(message.content) && message.content.length === 1) {
    const block = message.content[0];
    if (block?.type === 'text' && block.text === REWIND_MARKER_TEXT) return true;
  }
  return false;
}

function stripInlineMarkerBlocks(message) {
  if (!message || typeof message !== 'object' || isRewindWorkspaceNoteMessage(message)) {
    return { message, changed: false };
  }
  if (message.role !== 'user' || !Array.isArray(message.content) || message.content.length === 0) {
    return { message, changed: false };
  }
  let changed = false;
  const nextContent = [];
  for (const block of message.content) {
    if (block && block.type === 'text' && typeof block.text === 'string') {
      if (block.text === REWIND_MARKER_TEXT) {
        changed = true;
        continue;
      }
      if (block.text.startsWith(REWIND_MARKER_TEXT)) {
        let stripped = block.text;
        while (stripped.startsWith(REWIND_MARKER_TEXT)) {
          stripped = stripped.slice(REWIND_MARKER_TEXT.length);
        }
        changed = true;
        if (stripped) nextContent.push({ ...block, text: stripped });
        continue;
      }
    }
    nextContent.push(block);
  }
  if (!changed) return { message, changed: false };
  if (nextContent.length === 0) return { message: null, changed: true };
  return { message: { ...message, content: nextContent }, changed: true };
}

export function stripRewindMarkersFromLlmOptions(options) {
  if (!options || typeof options !== 'object' || Object.isFrozen(options) || !Array.isArray(options.messages)) return false;
  let changed = false;
  const filtered = [];
  for (const msg of options.messages) {
    if (isRewindMarkerMessage(msg)) {
      changed = true;
      continue;
    }
    const cleaned = stripInlineMarkerBlocks(msg);
    if (cleaned.changed) changed = true;
    if (cleaned.message) filtered.push(cleaned.message);
  }
  if (!changed || filtered.length === 0) return false;
  options.messages = filtered;
  return true;
}

export function computeRewindPlan(events, surfaceNodes, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const nodes = Array.isArray(surfaceNodes) ? surfaceNodes : [];
  if (nodes.length === 0) {
    throw new SideStoreError('NOTHING_TO_REWIND', 'Session has no model-visible messages to edit', 400);
  }

  const targetSeq = typeof options.targetSeq === 'number' && Number.isSafeInteger(options.targetSeq) && options.targetSeq >= 0
    ? options.targetSeq
    : null;
  const targetTurn = typeof options.targetTurn === 'number' && Number.isSafeInteger(options.targetTurn) && options.targetTurn >= 0
    ? options.targetTurn
    : null;

  // Map each event seq to its turn number as recorded by turn/start events.
  const seqToTurn = new Map();
  let currentTurn = 0;
  for (const ev of list) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.type === 'turn/start') {
      const explicitTurn = typeof ev.data?.turn === 'number' && Number.isSafeInteger(ev.data.turn)
        ? ev.data.turn
        : currentTurn + 1;
      currentTurn = explicitTurn;
    }
    if (typeof ev.seq === 'number') {
      seqToTurn.set(ev.seq, currentTurn);
    }
  }

  let startSeq = targetSeq;
  if (startSeq === null || !nodes.includes(startSeq)) {
    if (targetTurn !== null) {
      const candidate = nodes.find((seq) => {
        const ev = list[seq];
        return ev?.type === 'user/message' && seqToTurn.get(seq) === targetTurn;
      });
      if (candidate !== undefined) startSeq = candidate;
    }
  }

  if (startSeq === null || !nodes.includes(startSeq)) {
    throw new SideStoreError('TARGET_NOT_FOUND', 'Target message is no longer in the active model context', 404);
  }

  const startIdx = nodes.indexOf(startSeq);
  if (startIdx === 0 && list[startSeq]?.type === 'system/message') {
    throw new SideStoreError('PROTECTED_SYSTEM_NODE', 'Cannot replace the initial system prompt node', 400);
  }

  const endSeq = nodes[nodes.length - 1];
  const shadowedSeqs = nodes.slice(startIdx);
  if (shadowedSeqs.length === 0) {
    throw new SideStoreError('NOTHING_TO_REWIND', 'No surface nodes found to replace', 400);
  }

  const droppedTurnsSet = new Set();
  if (targetTurn !== null && targetTurn > 0) droppedTurnsSet.add(targetTurn);
  const startTurn = seqToTurn.get(startSeq);
  if (typeof startTurn === 'number' && startTurn > 0) droppedTurnsSet.add(startTurn);
  for (const ev of list) {
    if (!ev || typeof ev.seq !== 'number' || ev.seq < startSeq) continue;
    const t = seqToTurn.get(ev.seq);
    if (typeof t === 'number' && t > 0) droppedTurnsSet.add(t);
  }

  return {
    startSeq,
    endSeq,
    shadowedSeqs,
    droppedTurns: [...droppedTurnsSet].sort((a, b) => a - b),
  };
}

async function resolveTargetAgent(ctx, sessionId) {
  const controller = typeof ctx.get === 'function' ? ctx.get('sessionController') : ctx.sessionController;
  if (controller && typeof controller.resolveAgent === 'function') {
    const resolved = await controller.resolveAgent(sessionId);
    if (resolved && typeof resolved === 'object' && 'agent' in resolved && resolved.agent) {
      return resolved.agent;
    }
    if (resolved && typeof resolved === 'object' && 'error' in resolved && resolved.error) {
      throw new SideStoreError('SESSION_UNAVAILABLE', String(resolved.error.message || resolved.error), 404);
    }
  }
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents;
  if (agents && typeof agents.get === 'function') {
    const live = agents.get(sessionId);
    if (live) return live;
  }
  throw new SideStoreError('SESSION_UNAVAILABLE', `Unable to resolve active agent for session "${sessionId}"`, 404);
}

function resolveAgentCwd(agent, session) {
  const candidates = [
    agent?.cwd,
    agent?.workingDirectory,
    agent?.workspaceDir,
    session?.cwd,
    session?.workingDirectory,
    session?.workspaceDir,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

async function resolveSessionForRead(ctx, sessionId) {
  try {
    const agent = await resolveTargetAgent(ctx, sessionId);
    if (agent?.session) return agent.session;
  } catch {
    // Fall back to direct session store lookup when agent is not live.
  }
  const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions;
  if (sessions && typeof sessions.get === 'function') {
    const found = sessions.get(sessionId);
    if (found) return found;
  }
  throw new SideStoreError('SESSION_UNAVAILABLE', `Unable to resolve session "${sessionId}"`, 404);
}

export async function readSessionFileAttachment(ctx, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
  const attachmentId = typeof input.attachmentId === 'string' ? input.attachmentId.trim() : '';
  if (!sessionId) throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);
  if (!attachmentId) throw new SideStoreError('INVALID_ATTACHMENT_ID', 'attachmentId is required', 400);

  const session = await resolveSessionForRead(ctx, sessionId);
  const events = typeof session.snapshotEvents === 'function'
    ? session.snapshotEvents()
    : (Array.isArray(session.events) ? session.events : []);

  let matchedRef = null;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (!ev || ev.type !== 'user/message') continue;
    const blocks = Array.isArray(ev.data?.content) ? ev.data.content : [];
    for (const block of blocks) {
      if (block?.type === 'file' && block.attachment?.attachmentId === attachmentId) {
        matchedRef = block.attachment;
        break;
      }
    }
    if (matchedRef) break;
  }
  if (!matchedRef) {
    throw new SideStoreError('ATTACHMENT_NOT_FOUND', `File attachment "${attachmentId}" not found in session`, 404);
  }

  const attachments = typeof ctx.get === 'function' ? ctx.get('attachments') : ctx.attachments;
  if (!attachments) {
    throw new SideStoreError('ATTACHMENTS_UNAVAILABLE', 'Attachment storage service is unavailable', 503);
  }

  if (typeof attachments.readFileStream === 'function') {
    const chunks = [];
    for await (const chunk of attachments.readFileStream(matchedRef)) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return { attachment: matchedRef, data: Buffer.concat(chunks) };
  }
  if (typeof attachments.fileHostPath === 'function') {
    const hostPath = attachments.fileHostPath(matchedRef);
    if (hostPath) {
      const data = await readFile(hostPath);
      return { attachment: matchedRef, data };
    }
  }
  throw new SideStoreError('ATTACHMENTS_UNAVAILABLE', 'Attachment reader is unavailable', 503);
}

export async function inspectRewindChanges(ctx, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
  if (!sessionId) {
    throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);
  }

  const agent = await resolveTargetAgent(ctx, sessionId);
  const session = agent.session;
  if (!session || !session.surface || !Array.isArray(session.surface.nodes)) {
    throw new SideStoreError('SESSION_UNAVAILABLE', 'Session surface is unavailable', 500);
  }

  const plan = computeRewindPlan(session.events, session.surface.nodes, {
    targetSeq: input.targetSeq,
    targetTurn: input.targetTurn,
  });

  const changes = extractRewoundWorkspaceChanges(session.events, plan.startSeq, {
    cwd: resolveAgentCwd(agent, session),
  });

  return {
    sessionId,
    startSeq: plan.startSeq,
    endSeq: plan.endSeq,
    ...serializeInspectSummary(changes),
  };
}

export async function rewindSessionInPlace(ctx, store, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
  if (!sessionId) {
    throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);
  }

  const agent = await resolveTargetAgent(ctx, sessionId);
  const execute = async () => {
    if (agent.running === true || agent.status === 'running') {
      throw new SideStoreError('SESSION_BUSY', 'Please stop the running response before editing a previous message', 409);
    }
    const session = agent.session;
    if (!session || !session.surface || !Array.isArray(session.surface.nodes)) {
      throw new SideStoreError('SESSION_UNAVAILABLE', 'Session surface is unavailable', 500);
    }

    // Check for an unclosed turn tail.
    let openDepth = 0;
    for (const ev of session.events || []) {
      if (ev?.type === 'turn/start') openDepth += 1;
      else if (ev?.type === 'turn/end' && openDepth > 0) openDepth -= 1;
    }
    if (openDepth > 0) {
      throw new SideStoreError('SESSION_BUSY', 'Cannot edit while a turn is still open', 409);
    }

    const plan = computeRewindPlan(session.events, session.surface.nodes, {
      targetSeq: input.targetSeq,
      targetTurn: input.targetTurn,
    });

    const startEventTime = typeof session.events?.[plan.startSeq]?.time === 'number'
      ? session.events[plan.startSeq].time
      : null;
    const rewindNowMs = Date.now();
    const mem0Signals = extractRewoundMem0Signals(session.events, plan.startSeq, plan.shadowedSeqs);
    const workspaceChanges = extractRewoundWorkspaceChanges(session.events, plan.startSeq, {
      cwd: resolveAgentCwd(agent, session),
    });
    const shouldNotifyLlm = input.notifyLlm !== false && workspaceChanges.hasChanges;
    const replaceSurfaceOpts = {
      surfaceOp: {
        op: 'replace',
        startSeq: plan.startSeq,
        endSeq: plan.endSeq,
      },
      sourceEventSeqs: [...plan.shadowedSeqs],
    };

    let appended;
    if (shouldNotifyLlm) {
      appended = session.append(
        'user/message',
        {
          id: `msg-${randomUUID()}`,
          role: 'user',
          source: { kind: REWIND_WORKSPACE_NOTE_SOURCE_KIND },
          content: [
            {
              type: 'text',
              text: formatRewindWorkspaceNote(workspaceChanges),
            },
          ],
        },
        replaceSurfaceOpts,
      );
    } else {
      // Format v4 forbids system/developer/assistant surface events outside an open step,
      // whereas user/message is valid between turns and every pi-ai provider adapter
      // (Gemini, Anthropic, OpenAI Completions/Responses) skips empty user content: []
      // without sending any wire message or marker text to the LLM.
      appended = session.append(
        'user/message',
        {
          id: `msg-${randomUUID()}`,
          role: 'user',
          source: { kind: REWIND_SOURCE_KIND },
          content: [],
        },
        replaceSurfaceOpts,
      );
    }

    if (typeof session.flush === 'function') {
      await session.flush();
    }

    const mem0DbOpts = typeof input.mem0DbPath === 'string' ? { dbPath: input.mem0DbPath } : {};
    const mem0Cleanup = await purgeRewoundMem0Entries({
      sessionId,
      startSeq: plan.startSeq,
      startTimeMs: startEventTime,
      endTimeMs: rewindNowMs,
      signals: mem0Signals,
      ...mem0DbOpts,
    });

    // Only schedule the delayed async-capture sweep when a local dsh-mem0 store actually exists.
    if (!mem0Cleanup.skipped && startEventTime !== null && input.scheduleDelayedMem0Sweep !== false) {
      const timer = setTimeout(() => {
        void purgeRewoundMem0Entries({
          sessionId,
          startSeq: plan.startSeq,
          startTimeMs: startEventTime,
          endTimeMs: rewindNowMs + 10_000,
          signals: mem0Signals,
          ...mem0DbOpts,
        });
      }, 6000);
      if (typeof timer.unref === 'function') timer.unref();
    }

    const hiddenTurns = await store.recordHiddenTurns(sessionId, plan.droppedTurns);
    if (typeof store.clearPromptSuggestions === 'function') {
      await store.clearPromptSuggestions(sessionId);
    }
    return {
      sessionId,
      replacementSeq: appended?.seq ?? null,
      startSeq: plan.startSeq,
      endSeq: plan.endSeq,
      shadowedCount: plan.shadowedSeqs.length,
      droppedTurns: plan.droppedTurns,
      hiddenTurns,
      mem0Cleanup,
      workspaceChanges: {
        ...serializeInspectSummary(workspaceChanges),
        notifiedLlm: shouldNotifyLlm,
      },
    };
  };

  if (typeof agent.runMaintenance === 'function') {
    return agent.runMaintenance(execute);
  }
  return execute();
}
