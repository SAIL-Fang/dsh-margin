import { ANNOTATION_STATUSES, ANNOTATION_TAGS } from '../shared/constants.js';
import { formatBatchReviewPrompt } from '../shared/review-formatter.js';
import { SideStoreError } from './side-store.js';

export function createSideNotesToolDefinition(store) {
  return {
    name: 'dsh_side_notes',
    description: 'Read or manage inline text annotations and forked sidebar conversation context for the current or specified session.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'list_annotations',
            'add_annotation',
            'update_annotation',
            'resolve_annotation',
            'delete_annotation',
            'get_fork_context',
            'format_review',
          ],
          description: 'Operation to perform on session annotations or sidebar fork context.',
        },
        session_id: {
          type: 'string',
          description: 'Target session ID. Omit to use the calling agent session.',
        },
        include_parent: {
          type: 'boolean',
          description: 'For list_annotations on a forked side chat, also include parent session annotations (default true).',
        },
        annotation_id: {
          type: 'string',
          description: 'Annotation ID for update_annotation, resolve_annotation, or delete_annotation.',
        },
        selected_text: {
          type: 'string',
          description: 'Exact selected text snippet when adding an annotation.',
        },
        comment: {
          type: 'string',
          description: 'Annotation comment body for add_annotation or update_annotation.',
        },
        tag: {
          type: 'string',
          enum: [...ANNOTATION_TAGS],
          description: 'Annotation category tag: comment, fix, question, or note.',
        },
        status: {
          type: 'string',
          enum: [...ANNOTATION_STATUSES],
          description: 'Filter or target status: open or resolved.',
        },
        locale: {
          type: 'string',
          enum: ['zh', 'en'],
          description: 'Language for format_review output (default zh).',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
      },
      render(_args, value) {
        return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
      },
    },
    async execute(args, exec) {
      const input = args && typeof args === 'object' ? args : {};
      const sessionId = typeof input.session_id === 'string' && input.session_id.trim()
        ? input.session_id.trim()
        : (exec?.agent?.session?.id || '');

      try {
        switch (input.action) {
          case 'list_annotations': {
            const bundle = await store.getSessionBundle(sessionId, {
              includeParent: input.include_parent !== false,
            });
            const filter = (items) => items.filter((item) => {
              if (input.status && item.status !== input.status) return false;
              if (input.tag && item.tag !== input.tag) return false;
              return true;
            });
            return {
              ok: true,
              sessionId: bundle.sessionId,
              annotations: filter(bundle.annotations),
              parentAnnotations: filter(bundle.parentAnnotations),
              forkInfo: bundle.forkInfo,
            };
          }
          case 'add_annotation': {
            const created = await store.addAnnotation({
              sessionId,
              selectedText: input.selected_text,
              comment: input.comment,
              tag: input.tag,
            });
            return { ok: true, annotation: created };
          }
          case 'update_annotation': {
            const updated = await store.updateAnnotation({
              id: input.annotation_id,
              comment: input.comment,
              tag: input.tag,
              status: input.status,
            });
            return { ok: true, annotation: updated };
          }
          case 'resolve_annotation': {
            const updated = await store.updateAnnotation({
              id: input.annotation_id,
              status: input.status === 'open' ? 'open' : 'resolved',
            });
            return { ok: true, annotation: updated };
          }
          case 'delete_annotation': {
            const res = await store.deleteAnnotation(input.annotation_id);
            return { ok: true, ...res };
          }
          case 'get_fork_context': {
            const bundle = await store.getSessionBundle(sessionId, { includeParent: true });
            return {
              ok: true,
              sessionId: bundle.sessionId,
              forkInfo: bundle.forkInfo,
              sideChats: bundle.sideChats,
            };
          }
          case 'format_review': {
            const items = await store.listAnnotations(sessionId, {
              status: input.status || 'open',
            });
            const text = formatBatchReviewPrompt(items, {
              locale: input.locale || 'zh',
              onlyOpen: false,
            });
            return { ok: true, sessionId, count: items.length, markdown: text };
          }
          default:
            return { ok: false, code: 'UNKNOWN_ACTION', message: `Unsupported action "${String(input.action)}"` };
        }
      } catch (error) {
        if (error instanceof SideStoreError) {
          return { ok: false, code: error.code, message: error.message };
        }
        return { ok: false, code: 'INTERNAL_ERROR', message: String(error?.message || error) };
      }
    },
  };
}

export function registerSideNotesTool(ctx, store) {
  if (!ctx.tools || typeof ctx.tools.register !== 'function') {
    return () => {};
  }
  return ctx.tools.register(createSideNotesToolDefinition(store));
}
