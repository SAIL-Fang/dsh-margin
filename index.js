import { SideStore } from './src/host/side-store.js';
import { registerHttpApi } from './src/host/http-api.js';
import { registerSideNotesTool } from './src/host/agent-tool.js';
import {
  inspectRewindChanges,
  readSessionFileAttachment,
  rewindSessionInPlace,
  stripRewindMarkersFromLlmOptions,
} from './src/host/rewind.js';
import {
  forkSideChatSession,
  registerSideChatSystemPrompt,
  sanitizeSideChatSession,
} from './src/host/sidechat-policy.js';
import {
  appendTailOptionsReminderToLlmOptions,
  registerPromptSuggestionsPreStepReminder,
  registerPromptSuggestionsSystemPrompt,
  shouldInterceptLlmCallForSuggestions,
  wrapLlmStreamForPromptSuggestions,
} from './src/host/prompt-suggestions.js';

export const name = 'dsh-margin';

const BOOT_PURGE_SENTINEL = Symbol.for('dsh-margin.ephemeralBootPurged');
const COLD_BOOT_UPTIME_LIMIT_SEC = 60;

function isLiveAgentSession(ctx, sessionId) {
  if (!ctx || !sessionId) return false;
  try {
    const agents = typeof ctx.get === 'function' ? ctx.get('agents') : ctx.agents;
    if (agents && typeof agents.get === 'function' && agents.get(sessionId)) {
      return true;
    }
  } catch {
    // Ignore lookup errors.
  }
  return false;
}

async function archiveSessionBestEffort(ctx, sessionId) {
  if (!sessionId) return false;
  try {
    const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : ctx.workspaceRegistry;
    if (registry && typeof registry.archiveSession === 'function') {
      await registry.archiveSession(sessionId, { stopActivity: true });
      return true;
    }
    const controller = typeof ctx.get === 'function' ? ctx.get('workspaceController') : ctx.workspaceController;
    if (controller && typeof controller.archiveSession === 'function') {
      await controller.archiveSession({ sessionId, stopActivity: true });
      return true;
    }
  } catch {
    // Session may already be archived or removed; ignore cleanly.
  }
  return false;
}

export async function purgeEphemeralSideChatsOnBoot(ctx, store) {
  const records = await store.listAllSideChats();
  const purged = [];
  for (const rec of records) {
    if (!rec?.sideSessionId) continue;
    // Never archive or discard a side chat that has a live active agent in this process.
    if (isLiveAgentSession(ctx, rec.sideSessionId)) continue;
    await archiveSessionBestEffort(ctx, rec.sideSessionId);
    await store.removeSideChat(rec.sideSessionId);
    purged.push(rec.sideSessionId);
  }
  return purged;
}

function scheduleColdBootPurge(ctx, store) {
  if (globalThis[BOOT_PURGE_SENTINEL]) return;
  globalThis[BOOT_PURGE_SENTINEL] = true;
  // Only run boot-time cleanup during Host cold boot, never on mid-session plugin install or HMR reload.
  if (typeof process !== 'undefined' && typeof process.uptime === 'function' && process.uptime() > COLD_BOOT_UPTIME_LIMIT_SEC) {
    return;
  }
  void purgeEphemeralSideChatsOnBoot(ctx, store).catch(() => {});
}

export function apply(ctx, config = {}) {
  const store = new SideStore({
    storagePath: typeof config?.storagePath === 'string' ? config.storagePath : undefined,
  });
  const apiOptions = {
    rewindSession: (payload) => rewindSessionInPlace(ctx, store, payload),
    inspectRewind: (payload) => inspectRewindChanges(ctx, payload),
    readSessionFile: (payload) => readSessionFileAttachment(ctx, payload),
    discardSideChat: async (sideSessionId) => {
      const archived = await archiveSessionBestEffort(ctx, sideSessionId);
      const removed = await store.removeSideChat(sideSessionId);
      return { ...removed, archived };
    },
    promoteSideChat: async (sideSessionId) => {
      const removed = await store.removeSideChat(sideSessionId);
      return { ...removed, promoted: true };
    },
    forkSideChat: (payload) => forkSideChatSession(ctx, payload),
    sanitizeSideChat: (sideSessionId) => sanitizeSideChatSession(ctx, sideSessionId),
    onSettingsUpdated: () => {
      try { ctx.emit?.('system-prompt/change'); } catch { /* ignore */ }
    },
  };

  // Preload persisted settings & suggestions on boot so synchronous hooks see saved state immediately.
  void store.ensureLoaded().catch(() => {});

  if (typeof ctx.on === 'function') {
    registerPromptSuggestionsPreStepReminder(ctx, store);

    ctx.on('llm/stream', (options, next) => {
      try {
        stripRewindMarkersFromLlmOptions(options);
      } catch {
        // Never block LLM dispatch on marker cleanup.
      }
      let shouldSuggest = false;
      try {
        shouldSuggest = shouldInterceptLlmCallForSuggestions(ctx, options, store);
        if (shouldSuggest) {
          appendTailOptionsReminderToLlmOptions(options);
        }
      } catch {
        // Never block LLM dispatch on suggestion reminder injection.
      }
      const upstream = next();
      try {
        if (upstream && shouldSuggest) {
          const sid = String(options.sessionId || '').trim();
          return wrapLlmStreamForPromptSuggestions(upstream, {
            onComplete: async ({ hasToolCalls, finishKind, options: extracted }) => {
              if (hasToolCalls || finishKind !== 'stop') return;
              if (extracted.length > 0) {
                await store.setPromptSuggestions(sid, extracted, `llm-${Date.now()}`);
              } else {
                await store.clearPromptSuggestions(sid);
              }
            },
          });
        }
      } catch {
        // Never block LLM streaming on suggestion filtering.
      }
      return upstream;
    });

    ctx.on('session/event', (session, event) => {
      try {
        const sid = session?.id;
        if (!sid || !event) return;
        if (event.type === 'user/message' && event.data?.source?.kind === 'user') {
          void store.clearPromptSuggestions(sid).catch(() => {});
        } else if (event.type === 'turn/end') {
          const reasonKind = event.data?.reason?.kind;
          if (reasonKind === 'aborted' || reasonKind === 'error') {
            void store.clearPromptSuggestions(sid).catch(() => {});
          }
        }
      } catch {
        // Never interfere with session event fanout.
      }
    });
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      scope.effect(() => registerHttpApi(scope, store, apiOptions), 'dsh-side: http api');
    });
    ctx.inject(['tools'], (scope) => {
      scope.effect(() => registerSideNotesTool(scope, store), 'dsh-side: agent tool');
    });
    ctx.inject(['systemPrompt'], (scope) => {
      scope.effect(() => registerSideChatSystemPrompt(scope, store), 'dsh-side: sidechat policy prompt');
      scope.effect(() => registerPromptSuggestionsSystemPrompt(scope, store), 'dsh-side: prompt suggestions policy');
    });
    ctx.inject(['workspaceRegistry'], (scope) => {
      // Ephemeral scratchpad policy: archive & discard leftover side chats from prior runs on boot.
      scheduleColdBootPurge(scope, store);
    });
  } else {
    if (ctx.connection) {
      ctx.effect?.(() => registerHttpApi(ctx, store, apiOptions), 'dsh-side: http api');
    }
    if (ctx.tools) {
      ctx.effect?.(() => registerSideNotesTool(ctx, store), 'dsh-side: agent tool');
    }
    if (ctx.systemPrompt) {
      ctx.effect?.(() => registerSideChatSystemPrompt(ctx, store), 'dsh-side: sidechat policy prompt');
      ctx.effect?.(() => registerPromptSuggestionsSystemPrompt(ctx, store), 'dsh-side: prompt suggestions policy');
    }
    if (ctx.workspaceRegistry) {
      scheduleColdBootPurge(ctx, store);
    }
  }

  return store;
}
