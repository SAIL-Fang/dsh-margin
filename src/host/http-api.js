import { API_PATH, MAX_BODY_BYTES } from '../shared/constants.js';
import { formatBatchReviewPrompt, formatSingleAnnotationPrompt } from '../shared/review-formatter.js';
import { SideStoreError } from './side-store.js';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export function createHttpApiHandler(store, options = {}) {
  const rewindSession = typeof options.rewindSession === 'function' ? options.rewindSession : null;
  const inspectRewind = typeof options.inspectRewind === 'function' ? options.inspectRewind : null;
  const discardSideChat = typeof options.discardSideChat === 'function' ? options.discardSideChat : null;
  const promoteSideChat = typeof options.promoteSideChat === 'function' ? options.promoteSideChat : null;
  const sanitizeSideChat = typeof options.sanitizeSideChat === 'function' ? options.sanitizeSideChat : null;
  const forkSideChat = typeof options.forkSideChat === 'function' ? options.forkSideChat : null;
  const readSessionFile = typeof options.readSessionFile === 'function' ? options.readSessionFile : null;
  const onSettingsUpdated = typeof options.onSettingsUpdated === 'function' ? options.onSettingsUpdated : null;
  return async function handleSideRequest(request) {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'GET') {
        if (url.searchParams.get('action') === 'attachment.readFile') {
          if (!readSessionFile) {
            return jsonResponse(503, {
              ok: false,
              error: { code: 'ATTACHMENTS_UNAVAILABLE', message: 'File attachment reader is unavailable' },
            });
          }
          const sessionId = url.searchParams.get('sessionId') || '';
          const attachmentId = url.searchParams.get('attachmentId') || '';
          const { attachment, data } = await readSessionFile({ sessionId, attachmentId });
          return new Response(data, {
            status: 200,
            headers: {
              'Content-Type': 'application/octet-stream',
              'Cache-Control': 'private, no-store',
              'X-Content-Type-Options': 'nosniff',
              'X-Dsh-Side-File-Name': encodeURIComponent(attachment?.name || 'file'),
            },
          });
        }
        const sessionId = url.searchParams.get('sessionId') || '';
        const includeParent = url.searchParams.get('includeParent') !== '0';
        const data = await store.getSessionBundle(sessionId, { includeParent });
        return jsonResponse(200, { ok: true, data });
      }

      if (request.method !== 'POST') {
        return jsonResponse(405, { ok: false, error: { code: 'METHOD_NOT_ALLOWED', message: 'Use GET or POST' } });
      }

      const rawText = await request.text();
      if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
        return jsonResponse(413, { ok: false, error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body exceeds 256 KiB limit' } });
      }

      let payload;
      try {
        payload = rawText ? JSON.parse(rawText) : {};
      } catch {
        return jsonResponse(400, { ok: false, error: { code: 'INVALID_JSON', message: 'Request body must be valid JSON' } });
      }

      const action = typeof payload.action === 'string' ? payload.action : '';
      let data;

      switch (action) {
        case 'annotation.add':
          data = await store.addAnnotation(payload);
          break;
        case 'annotation.update':
          data = await store.updateAnnotation(payload);
          break;
        case 'annotation.toggleStatus':
          data = await store.toggleAnnotationStatus(payload.id);
          break;
        case 'annotation.delete':
          data = await store.deleteAnnotation(payload.id);
          break;
        case 'sidechat.link':
          data = await store.linkSideChat(payload);
          if (sanitizeSideChat && data?.sideSessionId) {
            try {
              await sanitizeSideChat(data.sideSessionId);
            } catch {
              // Best-effort sanitization; never fail sidechat.link.
            }
          }
          break;
        case 'sidechat.fork':
          if (!forkSideChat) {
            return jsonResponse(501, {
              ok: false,
              error: { code: 'HOST_FORK_UNAVAILABLE', message: 'Host native side-chat fork is unavailable' },
            });
          }
          data = await forkSideChat(payload);
          break;
        case 'sidechat.unlink':
          data = await store.unlinkSideChat(payload.sideSessionId);
          break;
        case 'sidechat.list':
          data = await store.listSideChats(payload.parentSessionId);
          break;
        case 'sidechat.getContext':
          data = await store.getForkContext(payload.sideSessionId);
          break;
        case 'sidechat.discard':
          data = discardSideChat
            ? await discardSideChat(payload.sideSessionId)
            : await store.removeSideChat(payload.sideSessionId);
          break;
        case 'sidechat.promote':
          data = promoteSideChat
            ? await promoteSideChat(payload.sideSessionId)
            : await store.removeSideChat(payload.sideSessionId);
          break;
        case 'session.rewindInspect':
          if (!inspectRewind) {
            data = { hasChanges: false, totalFiles: 0, totalCommands: 0, files: [], commands: [] };
            break;
          }
          data = await inspectRewind(payload);
          break;
        case 'session.rewind':
          if (!rewindSession) {
            return jsonResponse(503, {
              ok: false,
              error: { code: 'REWIND_UNAVAILABLE', message: 'In-place session rewind service is unavailable' },
            });
          }
          data = await rewindSession(payload);
          break;
        case 'review.format': {
          const items = await store.listAnnotations(payload.sessionId, {
            status: payload.onlyOpen === false ? undefined : 'open',
          });
          const selectedIds = Array.isArray(payload.ids) ? new Set(payload.ids) : null;
          const chosen = selectedIds ? items.filter((item) => selectedIds.has(item.id)) : items;
          const locale = typeof payload.locale === 'string' ? payload.locale : 'zh';
          const text = chosen.length === 1
            ? formatSingleAnnotationPrompt(chosen[0], { locale })
            : formatBatchReviewPrompt(chosen, { locale, onlyOpen: false });
          data = { count: chosen.length, text };
          break;
        }
        case 'settings.update':
          data = await store.updateSettings(payload);
          if (onSettingsUpdated) {
            try { onSettingsUpdated(data); } catch { /* ignore */ }
          }
          break;
        case 'suggestions.clear':
          await store.clearPromptSuggestions(payload.sessionId);
          data = { cleared: true, sessionId: payload.sessionId || '' };
          break;
        default:
          return jsonResponse(400, {
            ok: false,
            error: { code: 'UNKNOWN_ACTION', message: `Unsupported action "${action}"` },
          });
      }

      return jsonResponse(200, { ok: true, data });
    } catch (error) {
      if (error instanceof SideStoreError) {
        return jsonResponse(error.status, {
          ok: false,
          error: { code: error.code, message: error.message },
        });
      }
      return jsonResponse(500, {
        ok: false,
        error: { code: 'INTERNAL_ERROR', message: String(error?.message || error) },
      });
    }
  };
}

export function registerHttpApi(ctx, store, options = {}) {
  if (!ctx.connection || !ctx.connection.fetch || typeof ctx.connection.fetch.register !== 'function') {
    return () => {};
  }
  return ctx.connection.fetch.register({
    path: API_PATH,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: createHttpApiHandler(store, options),
  });
}
