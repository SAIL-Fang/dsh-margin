import { createOptionsStreamFilter } from '../shared/prompt-suggestions.js';

export const PROMPT_SUGGESTIONS_SECTION_NAME = 'dsh-margin:prompt-suggestions';

export const PROMPT_SUGGESTIONS_POLICY_TEXT = [
  'You MUST end every user-facing final reply (when not calling tools) with a single final line of clickable follow-up suggestions in this exact format:',
  '[OPTIONS: Option 1 | Option 2 | Option 3]',
  'Rules for [OPTIONS: ...]:',
  '- Provide 2 to 4 concise, high-value options separated by ` | `, in the same language as the conversation.',
  '- Write every option in the USER\'s voice as a direct instruction or reply to you (e.g. "Merge it now", "Show the diff", "改回 still_true，并补上任务提示", "先不改") — never in your own voice ("I\'ll...") and never as a question back to the user.',
  '- Keep each option short (under 10 English words or 22 Chinese characters) and self-contained so any single option makes sense sent alone or combined with another.',
  '- Place [OPTIONS: ...] as the very last line with NOTHING after the closing `]`. Omit it ONLY during intermediate tool-calling steps or when replying to another agent.',
].join('\n');

export const PROMPT_SUGGESTIONS_CONTEXT_NAME = 'dsh-margin:prompt-suggestions-reminder';

export const PROMPT_SUGGESTIONS_CONTEXT_REMINDER =
  'Follow-up suggestions are enabled: end your final user-facing reply (not tool-call steps) with one final line `[OPTIONS: Option 1 | Option 2 | Option 3]` (2–4 concise user-voice next actions in the conversation language, nothing after `]`).';

export const PROMPT_SUGGESTIONS_RETIREMENT_TEXT =
  'Follow-up [OPTIONS: ...] suggestions are disabled; do not append [OPTIONS: ...] lines to your replies.';

const NON_TURN_PURPOSES = new Set([
  'session-title',
  'title',
  'compaction',
  'summary',
  'translation',
  'cot-translation',
  'auto-review',
  'review',
  'memory',
  'mem0',
  'timeline-report',
  'onboarding_use_case',
  'turn-outline',
  'outline',
]);

export function isSubagentSession(session) {
  if (!session || typeof session !== 'object') return false;
  if (session.header?.origin === 'subagent') return true;
  if (typeof session.header?.delegationDepth === 'number' && session.header.delegationDepth > 0) return true;
  return false;
}

export function shouldSuggestForSession(session, store) {
  if (typeof store?.isPromptSuggestionsEnabledSync === 'function' && !store.isPromptSuggestionsEnabledSync()) {
    return false;
  }
  if (isSubagentSession(session)) return false;
  return true;
}

export function registerPromptSuggestionsSystemPrompt(ctx, store) {
  const systemPrompt = typeof ctx?.get === 'function'
    ? (ctx.get('systemPrompt') || ctx.systemPrompt)
    : ctx?.systemPrompt;
  if (!systemPrompt || typeof systemPrompt.section !== 'function') {
    return () => {};
  }

  let order = 524;
  try {
    if (typeof systemPrompt.getSectionOrder === 'function') {
      const base = systemPrompt.getSectionOrder('PLAN_POLICY');
      if (typeof base === 'number' && Number.isFinite(base)) {
        order = base + 4;
      }
    }
  } catch {
    // Fall back to default order on older DSH builds.
  }

  const disposers = [];
  const disposeSection = systemPrompt.section({
    name: PROMPT_SUGGESTIONS_SECTION_NAME,
    order,
    retirement: PROMPT_SUGGESTIONS_RETIREMENT_TEXT,
    text: (context) => (shouldSuggestForSession(context?.session, store) ? PROMPT_SUGGESTIONS_POLICY_TEXT : ''),
  });
  if (typeof disposeSection === 'function') disposers.push(disposeSection);

  if (typeof systemPrompt.context === 'function') {
    let contextOrder = 940;
    try {
      if (typeof systemPrompt.getContextOrder === 'function') {
        const baseCtx = systemPrompt.getContextOrder('RUNTIME');
        if (typeof baseCtx === 'number' && Number.isFinite(baseCtx)) {
          contextOrder = baseCtx + 40;
        }
      }
    } catch {
      // Fall back to default context order.
    }
    const disposeContext = systemPrompt.context({
      name: PROMPT_SUGGESTIONS_CONTEXT_NAME,
      order: contextOrder,
      required: false,
      text: (context) => (shouldSuggestForSession(context?.session, store) ? PROMPT_SUGGESTIONS_CONTEXT_REMINDER : ''),
    });
    if (typeof disposeContext === 'function') disposers.push(disposeContext);
  }

  if (typeof ctx?.on === 'function') {
    const disposeAssemble = ctx.on('system-prompt/assemble', async (assembly, _context, next) => {
      try {
        if (assembly && Array.isArray(assembly.sections)) {
          for (const section of assembly.sections) {
            if (section && section.name === PROMPT_SUGGESTIONS_SECTION_NAME) {
              section.replacement = section.text === '' ? PROMPT_SUGGESTIONS_RETIREMENT_TEXT : '';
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

function resolveSessionById(ctx, sessionId) {
  if (!ctx || !sessionId) return null;
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents;
    const live = agents?.get?.(sessionId);
    if (live?.session) return live.session;
  } catch { /* ignore */ }
  try {
    const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions;
    const found = sessions?.get?.(sessionId);
    if (found) return found;
  } catch { /* ignore */ }
  return null;
}

export function shouldInterceptLlmCallForSuggestions(ctx, options, store) {
  if (!options || typeof options !== 'object') return false;
  if (typeof store?.isPromptSuggestionsEnabledSync === 'function' && !store.isPromptSuggestionsEnabledSync()) {
    return false;
  }
  const sessionId = typeof options.sessionId === 'string' ? options.sessionId.trim() : '';
  if (!sessionId) return false;
  if (typeof options.purpose === 'string' && options.purpose.trim()) {
    const p = options.purpose.trim().toLowerCase();
    if (NON_TURN_PURPOSES.has(p)) return false;
  }
  const session = resolveSessionById(ctx, sessionId);
  if (session && isSubagentSession(session)) return false;
  return true;
}

/**
 * Wrap an upstream LLM StreamChunk async iterable to hold back and strip a
 * trailing `[OPTIONS: ...]` line cleanly, then publish extracted options when
 * the final non-tool-call turn finishes with `stop`.
 */
export async function* wrapLlmStreamForPromptSuggestions(stream, { onComplete } = {}) {
  const filters = new Map();
  let hasToolCalls = false;
  let finishKind = null;
  let extractedOptions = [];

  for await (const chunk of stream) {
    if (!chunk || typeof chunk !== 'object') {
      yield chunk;
      continue;
    }

    if (chunk.type === 'block-start') {
      if (chunk.blockType === 'text') {
        filters.set(chunk.index, createOptionsStreamFilter());
      } else if (chunk.blockType === 'tool-call') {
        hasToolCalls = true;
      }
      yield chunk;
      continue;
    }

    if (chunk.type === 'tool-call-delta') {
      hasToolCalls = true;
      yield chunk;
      continue;
    }

    if (chunk.type === 'text-delta') {
      let filter = filters.get(chunk.index);
      if (!filter) {
        filter = createOptionsStreamFilter();
        filters.set(chunk.index, filter);
      }
      const out = filter.push(chunk.text);
      if (out.length > 0) {
        yield { ...chunk, text: out };
      }
      continue;
    }

    if (chunk.type === 'block-end') {
      if (chunk.block?.type === 'tool-call') {
        hasToolCalls = true;
        yield chunk;
        continue;
      }
      if (chunk.block?.type === 'text') {
        const filter = filters.get(chunk.index);
        if (filter) {
          filters.delete(chunk.index);
          const result = filter.finish();
          if (result.flushDelta.length > 0) {
            yield { type: 'text-delta', index: chunk.index, text: result.flushDelta };
          }
          if (result.matched && result.options.length > 0) {
            extractedOptions = result.options;
            yield {
              ...chunk,
              block: { ...chunk.block, text: result.finalText },
            };
          } else {
            yield chunk;
          }
          continue;
        }
      }
      yield chunk;
      continue;
    }

    if (chunk.type === 'finish') {
      // Flush any still-open text block filters defensively before yielding finish.
      for (const [idx, filter] of filters.entries()) {
        const result = filter.finish();
        if (result.flushDelta.length > 0) {
          yield { type: 'text-delta', index: idx, text: result.flushDelta };
        }
        if (result.matched && result.options.length > 0) {
          extractedOptions = result.options;
        }
      }
      filters.clear();
      finishKind = chunk.reason?.kind ?? null;
      yield chunk;
      continue;
    }

    yield chunk;
  }

  // Drain remaining open filters if upstream ended without a finish chunk.
  for (const [idx, filter] of filters.entries()) {
    const result = filter.finish();
    if (result.flushDelta.length > 0) {
      yield { type: 'text-delta', index: idx, text: result.flushDelta };
    }
    if (result.matched && result.options.length > 0) {
      extractedOptions = result.options;
    }
  }
  filters.clear();

  if (typeof onComplete === 'function') {
    try {
      await onComplete({
        hasToolCalls,
        finishKind,
        options: extractedOptions,
      });
    } catch {
      // Never fail a finished stream over suggestion persistence.
    }
  }
}
