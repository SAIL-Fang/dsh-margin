import { SideStoreError } from './side-store.js';

export const SIDECHAT_POLICY_SECTION_NAME = 'dsh-margin:sidechat-policy';

export const SIDECHAT_POLICY_TEXT = [
  'This is a side conversation forked from the main conversation at the point above.',
  'Messages and tool calls here do not appear in the main conversation, though workspace edits affect the shared files.',
  'Answer the user\'s side question directly using read-only inspection by default; do not modify files or run mutating commands unless the user explicitly asks.',
].join('\n');

export const SIDECHAT_RETIREMENT_TEXT =
  'The earlier side-conversation read-only default no longer applies; handle requests under this session\'s normal permissions and instructions.';

export function isSideChatSession(session, store) {
  if (!session || typeof session !== 'object') return false;
  if (session.header?.origin === 'side') return true;
  const sid = session.id || session.header?.id;
  if (typeof sid === 'string' && sid && typeof store?.isKnownSideChatSync === 'function') {
    return store.isKnownSideChatSync(sid);
  }
  return false;
}

export function registerSideChatSystemPrompt(ctx, store) {
  const systemPrompt = typeof ctx?.get === 'function'
    ? (ctx.get('systemPrompt') || ctx.systemPrompt)
    : ctx?.systemPrompt;
  if (!systemPrompt || typeof systemPrompt.section !== 'function') {
    return () => {};
  }

  let order = 520;
  try {
    if (typeof systemPrompt.getSectionOrder === 'function') {
      const base = systemPrompt.getSectionOrder('PLAN_POLICY');
      if (typeof base === 'number' && Number.isFinite(base)) {
        order = base + 2;
      }
    }
  } catch {
    // Fall back to default order on older DSH builds.
  }

  const disposers = [];
  const disposeSection = systemPrompt.section({
    name: SIDECHAT_POLICY_SECTION_NAME,
    order,
    retirement: SIDECHAT_RETIREMENT_TEXT,
    text: (context) => (isSideChatSession(context?.session, store) ? SIDECHAT_POLICY_TEXT : ''),
  });
  if (typeof disposeSection === 'function') disposers.push(disposeSection);

  if (typeof ctx?.on === 'function') {
    const disposeAssemble = ctx.on('system-prompt/assemble', async (assembly, _context, next) => {
      try {
        if (assembly && Array.isArray(assembly.sections)) {
          for (const section of assembly.sections) {
            if (section && section.name === SIDECHAT_POLICY_SECTION_NAME) {
              section.replacement = section.text === '' ? SIDECHAT_RETIREMENT_TEXT : '';
            }
          }
        }
      } catch {
        // Never block prompt assembly.
      }
      return typeof next === 'function' ? next() : undefined;
    });
    if (typeof disposeAssemble === 'function') disposers.push(disposeAssemble);
  }

  return () => {
    for (const fn of disposers.splice(0)) {
      try { fn(); } catch { /* ignore */ }
    }
  };
}

function readLastEvent(events, type) {
  if (!Array.isArray(events)) return null;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i]?.type === type) return events[i];
  }
  return null;
}

function resolveService(ctx, key) {
  if (!ctx) return null;
  if (typeof ctx.get === 'function') {
    const found = ctx.get(key);
    if (found) return found;
  }
  return ctx[key] || null;
}

/**
 * Clean up inherited session-scoped control state on a freshly forked side chat so the
 * scratchpad never executes queued main-chat prompts or stays stuck in the main chat's
 * Todo list, Plan mode, or Goal.
 */
export async function sanitizeSideChatSession(ctx, sideSessionId) {
  const result = {
    sanitized: false,
    cleared: { inbox: false, todos: false, plan: false, goal: false },
  };
  if (!ctx || typeof sideSessionId !== 'string' || !sideSessionId.trim()) {
    return result;
  }

  const agents = resolveService(ctx, 'agents');
  const sessions = resolveService(ctx, 'sessions');
  const sessionController = resolveService(ctx, 'sessionController');
  const sessionProjections = resolveService(ctx, 'sessionProjections');

  let agent = null;
  try {
    agent = agents?.get?.(sideSessionId) || null;
  } catch { /* ignore */ }

  let session = agent?.session || null;
  if (!session) {
    try {
      session = sessions?.get?.(sideSessionId) || null;
    } catch { /* ignore */ }
  }
  if (!session && typeof sessionController?.resolveAgent === 'function') {
    try {
      const resolved = await sessionController.resolveAgent(sideSessionId);
      if (resolved && !('error' in resolved) && resolved.agent) {
        agent = resolved.agent;
        session = resolved.agent.session || null;
      }
    } catch { /* ignore */ }
  }

  if (agent?.inbox && typeof agent.inbox.clear === 'function') {
    try {
      agent.inbox.clear();
      result.cleared.inbox = true;
    } catch { /* ignore */ }
  }

  if (!session || typeof session.append !== 'function') {
    result.sanitized = result.cleared.inbox;
    return result;
  }

  let projValues = null;
  if (typeof sessionProjections?.getProjections === 'function') {
    try {
      const snap = sessionProjections.getProjections(session, ['todos', 'plan', 'goal']);
      projValues = snap?.values || null;
    } catch { /* ignore */ }
  }

  let events = null;
  try {
    if (typeof session.snapshotEvents === 'function') {
      events = session.snapshotEvents();
    }
  } catch { /* ignore */ }

  // 1. Clear inherited unfinished todos (also covers raw todo/write reminders).
  try {
    const projTodos = projValues?.todos;
    const lastTodoEvent = readLastEvent(events, 'todo/write');
    const hasUnfinishedTodo = Array.isArray(lastTodoEvent?.data?.todos)
      && lastTodoEvent.data.todos.some((todo) => todo && todo.status !== 'completed');
    if ((Array.isArray(projTodos) && projTodos.length > 0) || hasUnfinishedTodo) {
      session.append('todo/write', { todos: [] });
      result.cleared.todos = true;
    }
  } catch { /* ignore */ }

  // 2. Exit inherited Plan mode.
  try {
    const projPlan = projValues?.plan;
    const lastPlanEvent = readLastEvent(events, 'plan/mode');
    const planActive = projPlan
      ? (projPlan.active === true || projPlan.pending === true)
      : (lastPlanEvent?.data?.active === true);
    if (planActive) {
      session.append('plan/mode', { active: false });
      result.cleared.plan = true;
    }
  } catch { /* ignore */ }

  // 3. Clear inherited active Goal.
  try {
    const projGoal = projValues?.goal;
    if (projGoal && projGoal.goal && projGoal.goal.id) {
      const nextRevision = (typeof projGoal.goal.revision === 'number' ? projGoal.goal.revision : 0) + 1;
      const updatedAt = typeof projGoal.updatedAt === 'number' ? projGoal.updatedAt : 0;
      session.append('goal/change', {
        kind: 'goal/change',
        version: 1,
        operation: 'clear',
        cleared: { id: projGoal.goal.id, revision: nextRevision },
        clearedAt: Math.max(Date.now(), updatedAt),
      });
      result.cleared.goal = true;
    }
  } catch { /* ignore */ }

  result.sanitized = result.cleared.inbox
    || result.cleared.todos
    || result.cleared.plan
    || result.cleared.goal;
  return result;
}

/**
 * Fork a native `origin: 'side'` child session on DSH 0.4.0+ via Host `sessionController.forkSession`.
 * DSH 0.4.0 removed `origin` from the Client `sessions.fork` RPC and moved custom fork metadata
 * to this Host-side API, so calling it here writes durable `origin: 'side'` + `parentSession` into
 * the session header and lets DSH's workspace tree hide the side chat natively even if this plugin
 * is later disabled or uninstalled.
 */
export async function forkSideChatSession(ctx, input = {}) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId.trim() : '';
  if (!sessionId) {
    throw new SideStoreError('INVALID_SESSION_ID', 'sessionId is required', 400);
  }
  const sessionController = resolveService(ctx, 'sessionController');
  if (!sessionController || typeof sessionController.forkSession !== 'function') {
    throw new SideStoreError('HOST_FORK_UNAVAILABLE', 'Host sessionController.forkSession is unavailable', 501);
  }

  const cut = typeof input.atSeq === 'number' && Number.isSafeInteger(input.atSeq) && input.atSeq >= 0
    ? { kind: 'exact', seq: input.atSeq }
    : { kind: 'latest-completed-turn' };

  let resolvedParentId = sessionId;
  try {
    const result = await sessionController.forkSession(sessionId, (source) => {
      const header = source?.header;
      if (header?.origin === 'side' && typeof header.parentSession === 'string' && header.parentSession) {
        resolvedParentId = header.parentSession;
      }
      return {
        cut,
        meta: {
          origin: 'side',
          parentSession: resolvedParentId,
        },
      };
    });
    if (!result || typeof result.sessionId !== 'string' || !result.sessionId) {
      throw new SideStoreError('FORK_FAILED', 'Host forkSession returned no sessionId', 500);
    }
    return {
      sessionId: result.sessionId,
      origin: 'side',
      parentSessionId: resolvedParentId,
      workspaceAttached: true,
    };
  } catch (err) {
    if (err instanceof SideStoreError) throw err;
    const code = String(err?.code || '');
    const msg = String(err?.message || err || '');
    if (code === 'session/workspace-attach-failed' && typeof err?.details?.sessionId === 'string' && err.details.sessionId) {
      return {
        sessionId: err.details.sessionId,
        origin: 'side',
        parentSessionId: resolvedParentId,
        workspaceAttached: false,
      };
    }
    if (code === 'session/fork-unavailable' || msg.includes('fork-unavailable') || msg.includes('no completed turn')) {
      throw new SideStoreError('FORK_UNAVAILABLE', msg || 'fork-unavailable', 409);
    }
    if (code === 'session/not-found') {
      throw new SideStoreError('SESSION_NOT_FOUND', msg || 'Session not found', 404);
    }
    throw new SideStoreError('FORK_FAILED', msg || 'Failed to fork side session', 500);
  }
}
