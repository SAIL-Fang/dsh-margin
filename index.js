import { SideStore } from './src/host/side-store.js';
import { registerHttpApi } from './src/host/http-api.js';
import { registerSideNotesTool } from './src/host/agent-tool.js';
import {
  inspectRewindChanges,
  rewindSessionInPlace,
  stripRewindMarkersFromLlmOptions,
} from './src/host/rewind.js';
import {
  registerSideChatSystemPrompt,
  sanitizeSideChatSession,
} from './src/host/sidechat-policy.js';

export const name = 'dsh-margin';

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
    await archiveSessionBestEffort(ctx, rec.sideSessionId);
    await store.removeSideChat(rec.sideSessionId);
    purged.push(rec.sideSessionId);
  }
  return purged;
}

export function apply(ctx, config = {}) {
  const store = new SideStore({
    storagePath: typeof config?.storagePath === 'string' ? config.storagePath : undefined,
  });
  const apiOptions = {
    rewindSession: (payload) => rewindSessionInPlace(ctx, store, payload),
    inspectRewind: (payload) => inspectRewindChanges(ctx, payload),
    discardSideChat: async (sideSessionId) => {
      const archived = await archiveSessionBestEffort(ctx, sideSessionId);
      const removed = await store.removeSideChat(sideSessionId);
      return { ...removed, archived };
    },
    promoteSideChat: async (sideSessionId) => {
      const removed = await store.removeSideChat(sideSessionId);
      return { ...removed, promoted: true };
    },
    sanitizeSideChat: (sideSessionId) => sanitizeSideChatSession(ctx, sideSessionId),
  };

  if (typeof ctx.on === 'function') {
    ctx.on('llm/stream', (options, next) => {
      try {
        stripRewindMarkersFromLlmOptions(options);
      } catch {
        // Never block LLM dispatch on marker cleanup.
      }
      return next();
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
    });
    ctx.inject(['workspaceRegistry'], (scope) => {
      // Ephemeral scratchpad policy: archive & discard leftover side chats from prior runs on boot.
      void purgeEphemeralSideChatsOnBoot(scope, store).catch(() => {});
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
    }
    if (ctx.workspaceRegistry) {
      void purgeEphemeralSideChatsOnBoot(ctx, store).catch(() => {});
    }
  }

  return store;
}
