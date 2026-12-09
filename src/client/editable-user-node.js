import { matchAttachedAnnotationsBlock } from '../shared/review-formatter.js';
import { createEditSkillPicker, editSkillKeyAction } from './edit-skill-picker.js';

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

export function extractEditableImages(content) {
  const items = [];
  const list = Array.isArray(content) ? content : [];
  for (let i = 0; i < list.length; i += 1) {
    const block = list[i];
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'image' && block.attachment !== undefined) {
      const attId = block.attachment?.attachmentId || 'img';
      items.push({ key: `${attId}:${i}`, attachment: block.attachment });
    }
  }
  return items;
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

function formatLocaleTemplate(template, vars) {
  return String(template || '').replace(/\{(\w+)\}/g, (_, key) => (
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : `{${key}}`
  ));
}

export function createEditableUserMessageNodeView(React, { ctx, controller, translate }) {
  const h = React.createElement;

  function RewindDiskChangesBanner({ changes, notifyLlm, disabled, onToggleNotify }) {
    if (!changes || !changes.hasChanges) return null;
    const totalFiles = Number(changes.totalFiles || changes.files?.length || 0);
    const totalCommands = Number(changes.totalCommands || changes.commands?.length || 0);
    let headline;
    if (totalFiles > 0 && totalCommands > 0) {
      headline = formatLocaleTemplate(translate('edit.diskChangesBoth'), {
        files: totalFiles,
        commands: totalCommands,
      });
    } else if (totalFiles > 0) {
      headline = formatLocaleTemplate(translate('edit.diskChangesFiles'), { count: totalFiles });
    } else {
      headline = formatLocaleTemplate(translate('edit.diskChangesCommands'), { count: totalCommands });
    }

    const previewItems = [];
    const maxPreview = 4;
    for (const file of Array.isArray(changes.files) ? changes.files : []) {
      if (previewItems.length >= maxPreview) break;
      const badgeKey = file.status === 'interrupted'
        ? 'edit.actionInterrupted'
        : (file.action === 'created'
          ? 'edit.actionCreated'
          : (file.action === 'deleted' ? 'edit.actionDeleted' : 'edit.actionModified'));
      previewItems.push({
        key: `file:${file.path || file.displayPath}`,
        badge: translate(badgeKey),
        label: file.displayPath || file.path,
        title: file.path || file.displayPath,
      });
    }
    for (const cmd of Array.isArray(changes.commands) ? changes.commands : []) {
      if (previewItems.length >= maxPreview) break;
      previewItems.push({
        key: `cmd:${cmd.command}`,
        badge: translate('edit.commandLabel'),
        label: cmd.command,
        title: cmd.description ? `${cmd.description}: ${cmd.command}` : cmd.command,
      });
    }
    const remaining = Math.max(0, (totalFiles + totalCommands) - previewItems.length);

    return h('div', { className: 'dsh-side-rewind-notice', role: 'status' },
      h('div', { className: 'dsh-side-rewind-notice-header' },
        h('svg', {
          className: 'dsh-side-rewind-notice-icon',
          viewBox: '0 0 16 16',
          width: 14,
          height: 14,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          'aria-hidden': 'true',
        },
        h('circle', { cx: 8, cy: 8, r: 6.2 }),
        h('line', { x1: 8, y1: 5, x2: 8, y2: 8.5 }),
        h('circle', { cx: 8, cy: 11, r: 0.7, fill: 'currentColor', stroke: 'none' })),
        h('span', { className: 'dsh-side-rewind-notice-title' }, headline)),
      previewItems.length > 0
        ? h('div', { className: 'dsh-side-rewind-notice-list' },
          previewItems.map((item) => h('span', {
            key: item.key,
            className: 'dsh-side-rewind-chip',
            title: item.title,
          },
          h('span', { className: 'dsh-side-rewind-chip-badge' }, item.badge),
          h('span', { className: 'dsh-side-rewind-chip-label' }, item.label))),
          remaining > 0
            ? h('span', { className: 'dsh-side-rewind-chip dsh-side-rewind-chip--more' },
              formatLocaleTemplate(translate('edit.diskChangesMore'), { count: remaining }))
            : null)
        : null,
      h('label', { className: 'dsh-side-rewind-notice-toggle' },
        h('input', {
          type: 'checkbox',
          checked: notifyLlm,
          disabled,
          onChange: (e) => onToggleNotify(Boolean(e.currentTarget.checked)),
        }),
        h('span', null, translate('edit.diskChangesNotifyLabel'))));
  }

  function EditableImageThumb({ item, loadImage, disabled, onRemove }) {
    const attachment = item.attachment;
    const [src, setSrc] = React.useState(() => (
      typeof loadImage?.peek === 'function' ? (loadImage.peek(attachment) ?? null) : null
    ));
    const [failed, setFailed] = React.useState(false);

    React.useEffect(() => {
      if (typeof loadImage !== 'function') return undefined;
      const peeked = typeof loadImage.peek === 'function' ? (loadImage.peek(attachment) ?? null) : null;
      setSrc(peeked);
      setFailed(false);
      if (peeked) return undefined;
      let cancelled = false;
      void Promise.resolve(loadImage(attachment))
        .then((url) => { if (!cancelled) setSrc(url || null); })
        .catch(() => { if (!cancelled) setFailed(true); });
      return () => { cancelled = true; };
    }, [attachment, loadImage]);

    const label = attachment?.name || translate('edit.imageLabel');
    const removeLabel = formatLocaleTemplate(translate('edit.removeImage'), { name: label });

    return h('div', { className: 'dsh-side-edit-img-item', 'data-dsh-side-edit-image': item.key },
      src
        ? h('img', { className: 'dsh-side-edit-img-thumb', src, alt: label, title: label })
        : h('span', { className: 'dsh-side-edit-img-placeholder', title: label },
          failed ? translate('edit.imageFailed') : translate('edit.imageLoading')),
      h('button', {
        type: 'button',
        className: 'dsh-side-edit-img-remove',
        disabled,
        title: translate('edit.removeImageTooltip'),
        'aria-label': removeLabel,
        onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
        onClick: () => onRemove(item.key),
      },
      h('svg', {
        viewBox: '0 0 12 12',
        width: 10,
        height: 10,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M3 3l6 6M9 3l-6 6' }))));
  }

  function SkillEditorTextarea({
    sessionId, draft, keptImages, loadImage, onRemoveImage, onChange, onCancel, onSave, disabled, canSave, error,
    diskChanges, notifyLlm, onToggleNotify,
  }) {
    const textareaRef = React.useRef(null);
    const listRef = React.useRef(null);
    const pickerRef = React.useRef(null);
    const composing = React.useRef(false);
    const lastSelection = React.useRef(null);
    const pendingCaret = React.useRef(null);
    const [menu, setMenu] = React.useState({ status: 'closed', items: [], index: 0 });
    const listId = `dsh-side-edit-skills-${React.useId()}`;
    const hintId = `${listId}-hint`;
    const hasOptions = menu.status === 'ready' && menu.items.length > 0;

    function placeCaret(el, caret) {
      // Focus/selection changes made by the editor itself must not open suggestions.
      lastSelection.current = { text: el.value, start: caret, end: caret };
      el.focus({ preventScroll: true });
      el.setSelectionRange(caret, caret);
    }

    React.useLayoutEffect(() => {
      const picker = createEditSkillPicker(ctx, sessionId, setMenu);
      pickerRef.current = picker;
      const el = textareaRef.current;
      placeCaret(el, el.value.length);
      return () => {
        picker.dispose();
        pickerRef.current = null;
      };
    }, [sessionId]);

    React.useLayoutEffect(() => {
      // Wait for React to commit the picked text before restoring its insertion point.
      if (pendingCaret.current !== null) {
        placeCaret(textareaRef.current, pendingCaret.current);
        pendingCaret.current = null;
      }
    }, [draft, menu.status]);

    React.useLayoutEffect(() => {
      const list = listRef.current;
      const row = list?.children[menu.index];
      if (!row) return;
      // Scroll only this list, never the conversation containing it.
      const top = row.offsetTop;
      const bottom = top + row.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }, [menu.items, menu.index]);

    function trackSelection(el) {
      if (disabled || composing.current || !el.matches(':focus')) return;
      const { value: text, selectionStart: start, selectionEnd: end } = el;
      const last = lastSelection.current;
      if (last && last.text === text && last.start === start && last.end === end) return;
      lastSelection.current = { text, start, end };
      pickerRef.current?.track(text, start, end);
    }

    function pick(index) {
      const el = textareaRef.current;
      if (!el || disabled || composing.current) return false;
      const result = pickerRef.current?.pick(index, el.value, el.selectionStart, el.selectionEnd);
      if (!result) return false;
      pendingCaret.current = result.caret;
      onChange(result.text);
      return true;
    }

    function save() {
      if (disabled || composing.current || !canSave) return;
      pickerRef.current?.dismiss();
      void onSave();
    }

    function handleKeyDown(e) {
      if (disabled) return;
      switch (editSkillKeyAction(e, menu, composing.current)) {
        case 'save': save(); break;
        case 'cancel': onCancel(); break;
        case 'dismiss': pickerRef.current?.dismiss(); break;
        case 'previous': pickerRef.current?.move(-1); break;
        case 'next': pickerRef.current?.move(1); break;
        case 'pick': if (!pick(menu.index)) return; break;
        case 'wait': break;
        default: return; // Keep native text editing, including Shift+Enter.
      }
      e.preventDefault();
      e.stopPropagation();
    }

    const statusKey = menu.status === 'loading' ? 'edit.skillLoading'
      : menu.status === 'error' ? 'edit.skillError'
        : menu.status === 'ready' && !hasOptions ? 'edit.skillEmpty' : null;

    return h('div', { className: 'dsh-side-user-editor' },
      Array.isArray(keptImages) && keptImages.length > 0
        ? h('div', {
          className: 'dsh-side-edit-images',
          role: 'group',
          'aria-label': translate('edit.attachedImages'),
        }, keptImages.map((item) => h(EditableImageThumb, {
          key: item.key,
          item,
          loadImage,
          disabled,
          onRemove: onRemoveImage,
        })))
        : null,
      h('textarea', {
        ref: textareaRef,
        className: 'dsh-side-user-editor-textarea',
        value: draft,
        readOnly: disabled,
        placeholder: translate('edit.placeholder'),
        rows: Math.min(10, Math.max(2, draft.split('\n').length)),
        'aria-label': translate('edit.messageLabel'),
        'aria-autocomplete': 'list',
        'aria-haspopup': 'listbox',
        'aria-controls': hasOptions ? listId : undefined,
        'aria-activedescendant': hasOptions ? `${listId}-${menu.index}` : undefined,
        'aria-describedby': hintId,
        onChange: (e) => {
          onChange(e.currentTarget.value);
          trackSelection(e.currentTarget);
        },
        onSelect: (e) => trackSelection(e.currentTarget),
        onCompositionStart: () => {
          composing.current = true;
          pickerRef.current?.dismiss();
        },
        onCompositionEnd: (e) => {
          composing.current = false;
          trackSelection(e.currentTarget);
        },
        onBlur: () => pickerRef.current?.dismiss(),
        onKeyDown: handleKeyDown,
      }),
      error ? h('div', { className: 'dsh-side-error', role: 'alert' }, error) : null,
      h(RewindDiskChangesBanner, {
        changes: diskChanges,
        notifyLlm,
        disabled,
        onToggleNotify,
      }),
      h('div', { className: 'dsh-side-user-editor-footer' },
        h('span', { id: hintId, className: 'dsh-side-user-editor-hint' }, translate('edit.skillHint')),
        h('div', { className: 'dsh-side-user-editor-actions' },
          h('button', {
            type: 'button', className: 'dsh-side-btn', disabled, onClick: onCancel,
          }, translate('edit.cancel')),
          h('button', {
            type: 'button', className: 'dsh-side-btn dsh-side-btn--primary',
            disabled: disabled || !canSave, onClick: save,
          }, disabled ? translate('edit.sending') : translate('edit.saveAndSend')))),
      statusKey ? h('div', { className: 'dsh-side-user-skill-status', role: 'status' }, translate(statusKey)) : null,
      hasOptions ? h('div', {
        ref: listRef, id: listId, className: 'dsh-side-user-skill-list',
        role: 'listbox', 'aria-label': translate('edit.skillList'),
      }, menu.items.map((item, index) => h('div', {
        key: item.name, id: `${listId}-${index}`, className: 'dsh-side-user-skill-option',
        role: 'option', 'aria-selected': index === menu.index,
        onMouseMove: () => { if (index !== menu.index) pickerRef.current?.highlight(index); },
        // Keep the textarea's focus and live selection through the ensuing click.
        onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
        onClick: () => pick(index),
      }, `/${item.name}`, item.description ? h('span', {
        className: 'dsh-side-user-skill-description', title: item.description,
      }, item.description) : null))) : null);
  }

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
    const [keptImages, setKeptImages] = React.useState([]);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [copied, setCopied] = React.useState(false);
    const [diskChanges, setDiskChanges] = React.useState(null);
    const [notifyLlm, setNotifyLlm] = React.useState(true);
    const restoreEditFocus = React.useRef(false);
    const editButtonRef = React.useCallback(button => {
      if (button && restoreEditFocus.current) {
        restoreEditFocus.current = false;
        button.focus({ preventScroll: true });
      }
    }, []);

    React.useEffect(() => {
      if (!editing || typeof controller.inspectRewindChanges !== 'function') {
        setDiskChanges(null);
        return undefined;
      }
      let cancelled = false;
      const targetSeq = typeof data.seq === 'number' ? data.seq : (typeof node?.anchorSeq === 'number' ? node.anchorSeq : undefined);
      const targetTurn = resolveTurnNumber(node);
      void controller.inspectRewindChanges(sessionId, { targetSeq, targetTurn })
        .then((result) => {
          if (!cancelled && result && result.hasChanges) {
            setDiskChanges(result);
          } else if (!cancelled) {
            setDiskChanges(null);
          }
        })
        .catch(() => {
          if (!cancelled) setDiskChanges(null);
        });
      return () => { cancelled = true; };
    }, [editing, sessionId, data.seq, node]);

    const parts = React.useMemo(() => extractContentParts(data.content), [data.content]);
    const initialImages = React.useMemo(() => extractEditableImages(data.content), [data.content]);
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
      setKeptImages(initialImages);
      setError('');
      setDiskChanges(null);
      setNotifyLlm(true);
      setEditing(true);
    };

    const handleCancel = () => {
      restoreEditFocus.current = true;
      setEditing(false);
      setKeptImages([]);
      setDiskChanges(null);
      setError('');
    };

    const handleRemoveImage = (imageKey) => {
      setKeptImages((prev) => prev.filter((item) => item.key !== imageKey));
      if (error) setError('');
    };

    const handleSaveAndSend = async () => {
      if (busy) return;
      const trimmedDraft = draft.trim();
      const combined = preservedPrefix ? `${preservedPrefix}${trimmedDraft}` : trimmedDraft;
      if (!combined.trim() && keptImages.length === 0) return;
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
          notifyLlm,
          keptImages: keptImages.map((item) => item.attachment),
        });
        setEditing(false);
        setKeptImages([]);
        setDiskChanges(null);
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
        h(SkillEditorTextarea, {
          key: sessionId, sessionId, draft, keptImages, loadImage, error,
          disabled: busy,
          canSave: Boolean(draft.trim() || preservedPrefix || keptImages.length > 0),
          diskChanges,
          notifyLlm,
          onToggleNotify: setNotifyLlm,
          onRemoveImage: handleRemoveImage,
          onChange: (text) => {
            setDraft(text);
            if (error) setError('');
          },
          onCancel: handleCancel,
          onSave: handleSaveAndSend,
        }));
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
        !readOnly && isLatestUserTurn && (parts.text || initialImages.length > 0)
          ? h('button', {
            ref: editButtonRef,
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
