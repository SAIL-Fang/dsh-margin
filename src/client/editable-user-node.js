import { matchAttachedAnnotationsBlock } from '../shared/review-formatter.js';

function extractContentParts(content) {
  const texts = [];
  const attachments = [];
  const rest = [];
  for (const block of Array.isArray(content) ? content : []) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      texts.push(block.text);
    } else if (block.type === 'image' && block.attachment !== undefined) {
      attachments.push({ type: 'image', image: { attachment: block.attachment } });
    } else if (block.type === 'file' && block.attachment !== undefined) {
      attachments.push({ type: 'file', file: block.attachment });
    } else {
      rest.push(block);
    }
  }
  return { text: texts.join(''), attachments, rest };
}

function formatMessageClock(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function resolveTurnNumber(node) {
  const loc = node?.location;
  if (!loc || typeof loc !== 'object') return undefined;
  if (typeof loc.turn === 'number') return loc.turn;
  if (loc.turn && typeof loc.turn.turn === 'number') return loc.turn.turn;
  return undefined;
}

export function createEditableUserMessageNodeView(React, { ctx, controller, translate }) {
  const h = React.createElement;

  return React.memo(function EditableUserMessageNodeView({
    sessionId, node, renderFactorySlot, loadImage, useSession, useChat,
  }) {
    const data = node?.data || {};
    const running = typeof useSession === 'function' ? useSession((s) => Boolean(s?.running)) : false;
    const readOnly = typeof useSession === 'function'
      ? useSession((s) => Boolean(s?.removed || (s?.subagent !== null && s?.subagent?.address?.mode !== 'continuable')))
      : false;
    const thisTurn = resolveTurnNumber(node);
    const latestVisibleTurn = typeof useChat === 'function'
      ? useChat((snapshot) => {
        const order = snapshot?.timeline?.turnOrder;
        if (!Array.isArray(order) || order.length === 0) return undefined;
        const hidden = new Set(controller.getHiddenTurns(sessionId));
        for (let i = order.length - 1; i >= 0; i -= 1) {
          if (!hidden.has(order[i])) return order[i];
        }
        return order[order.length - 1];
      })
      : undefined;
    const isLatestUserTurn = latestVisibleTurn === undefined || thisTurn === undefined
      ? true
      : thisTurn === latestVisibleTurn;

    const [editing, setEditing] = React.useState(false);
    const [draft, setDraft] = React.useState('');
    const [preservedPrefix, setPreservedPrefix] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [copied, setCopied] = React.useState(false);
    const textareaRef = React.useRef(null);

    const parts = React.useMemo(() => extractContentParts(data.content), [data.content]);
    const prepared = React.useMemo(() => ({
      text: parts.text,
      attachments: parts.attachments,
      extraBlocks: parts.rest,
      ...(data.referenceLabels === undefined ? {} : { referenceLabels: data.referenceLabels }),
    }), [parts, data.referenceLabels]);

    const facts = React.useMemo(() => ({
      ...(data.referenceLabels === undefined ? {} : { sessionLabels: data.referenceLabels }),
      ...(data.skillNames === undefined ? {} : { skillNames: data.skillNames }),
    }), [data.referenceLabels, data.skillNames]);

    React.useEffect(() => {
      if (editing && textareaRef.current) {
        const el = textareaRef.current;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, [editing]);

    const startEditing = () => {
      if (running) {
        setError(translate('edit.busyError'));
        return;
      }
      const raw = parts.text || '';
      const matched = matchAttachedAnnotationsBlock(raw, 0);
      if (matched && matched.data?.hasTrailingText) {
        setPreservedPrefix(raw.slice(0, matched.end));
        setDraft(raw.slice(matched.end));
      } else {
        setPreservedPrefix('');
        setDraft(raw);
      }
      setError('');
      setEditing(true);
    };

    const handleCancel = () => {
      setEditing(false);
      setError('');
    };

    const handleSaveAndSend = async () => {
      if (busy) return;
      const trimmedDraft = draft.trim();
      const combined = preservedPrefix ? `${preservedPrefix}${trimmedDraft}` : trimmedDraft;
      if (!combined.trim()) return;
      if (running) {
        setError(translate('edit.busyError'));
        return;
      }
      setBusy(true);
      setError('');
      try {
        const targetSeq = typeof data.seq === 'number' ? data.seq : (typeof node?.anchorSeq === 'number' ? node.anchorSeq : undefined);
        const targetTurn = resolveTurnNumber(node);
        await controller.rewindAndResend(sessionId, {
          targetSeq,
          targetTurn,
          newText: combined,
        });
        setEditing(false);
      } catch (err) {
        if (err?.code === 'RESTART_REQUIRED' || String(err?.message) === 'RESTART_REQUIRED') {
          setError(translate('edit.restartRequired'));
        } else {
          setError(String(err?.message || err));
        }
      } finally {
        setBusy(false);
      }
    };

    const handleCopy = async () => {
      try {
        await navigator.clipboard.writeText(parts.text || '');
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      } catch {
        // Ignore clipboard denial.
      }
    };

    const clock = formatMessageClock(data.time);

    if (editing) {
      return h('div', { className: 'dsh-side-user-row', 'data-dsh-side-ui': 'user-message-editor' },
        h('div', { className: 'dsh-side-user-editor' },
          h('textarea', {
            ref: textareaRef,
            className: 'dsh-side-user-editor-textarea',
            value: draft,
            placeholder: translate('edit.placeholder'),
            rows: Math.min(10, Math.max(2, draft.split('\n').length)),
            onChange: (e) => {
              setDraft(e.target.value);
              if (error) setError('');
            },
            onKeyDown: (e) => {
              if (e.isComposing || e.nativeEvent?.isComposing) return;
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSaveAndSend();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                handleCancel();
              }
            },
          }),
          error ? h('div', { className: 'dsh-side-error', role: 'alert' }, error) : null,
          h('div', { className: 'dsh-side-user-editor-footer' },
            h('button', {
              type: 'button',
              className: 'dsh-side-btn',
              disabled: busy,
              onClick: handleCancel,
            }, translate('edit.cancel')),
            h('button', {
              type: 'button',
              className: 'dsh-side-btn dsh-side-btn--primary',
              disabled: busy || (!draft.trim() && !preservedPrefix),
              onClick: () => { void handleSaveAndSend(); },
            }, busy ? translate('edit.sending') : translate('edit.saveAndSend')))));
    }

    return h('div', { className: 'dsh-side-user-row' },
      renderFactorySlot('conversation.chat.user.content', {
        content: prepared,
        loadImage,
        facts,
        interactive: true,
      }),
      error ? h('div', { className: 'dsh-side-error', role: 'alert', style: { marginTop: '4px' } }, error) : null,
      h('div', { className: 'dsh-side-user-actions', 'data-dsh-side-ui': 'user-actions' },
        clock ? h('span', { className: 'dsh-side-user-clock' }, clock) : null,
        h('button', {
          type: 'button',
          className: 'dsh-side-user-action-btn',
          title: copied ? translate('edit.copied') : translate('edit.copy'),
          'aria-label': translate('edit.copy'),
          onClick: () => { void handleCopy(); },
        },
        copied
          ? h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8 },
            h('path', { d: 'M3.5 8.5L6.5 11.5L12.5 4.5' }))
          : h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
            h('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5 }),
            h('path', { d: 'M3.5 10.5H3a1.5 1.5 0 0 1-1.5-1.5V3A1.5 1.5 0 0 1 3 1.5h6A1.5 1.5 0 0 1 10.5 3v.5' }))),
        !readOnly && isLatestUserTurn && parts.text
          ? h('button', {
            type: 'button',
            className: 'dsh-side-user-action-btn',
            title: running ? translate('edit.busyError') : translate('edit.button'),
            'aria-label': translate('edit.button'),
            disabled: running,
            onClick: startEditing,
          },
          h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
            h('path', { d: 'M11.4 2.6a1.4 1.4 0 0 1 2 2L5.6 12.4 2.5 13.5l1.1-3.1 7.8-7.8Z' })))
          : null));
  });
}
