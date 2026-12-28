import {
  combineEditableNotesAndDraft,
  extractEditableNotesBlock,
} from '../shared/review-formatter.js';
import { createEditSkillPicker, editSkillKeyAction } from './edit-skill-picker.js';
import {
  MAX_EDIT_PLUGIN_REFERENCES,
  MAX_EDIT_SESSION_REFERENCES,
  SESSION_DRAG_MIME,
  allocateSessionRefLabel,
  createEditReferencePicker,
  editReferenceHit,
  editReferenceKeyAction,
  extractInitialEditSessionRefs,
  findActiveEditSessionRefs,
  removeSessionRefFromDraft,
  serializeEditSessionRefs,
} from './edit-reference-picker.js';

const ACCEPTED_IMAGE_MEDIA_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function inferEditableImageMediaType(file) {
  if (!file || typeof file !== 'object') return '';
  const rawType = typeof file.type === 'string' ? file.type.trim().toLowerCase() : '';
  if (ACCEPTED_IMAGE_MEDIA_TYPES.has(rawType)) return rawType;
  if (rawType === 'image/jpg') return 'image/jpeg';
  const name = typeof file.name === 'string' ? file.name.trim().toLowerCase() : '';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return '';
  const ext = name.slice(dot + 1);
  switch (ext) {
    case 'png': return 'image/png';
    case 'jpg':
    case 'jpeg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'gif': return 'image/gif';
    default: return '';
  }
}

export function extractFilesFromDataTransfer(transfer) {
  const files = [];
  let skippedDirectories = 0;
  if (!transfer || typeof transfer !== 'object') {
    return { files, skippedDirectories };
  }
  const items = transfer.items;
  if (items && typeof items.length === 'number' && items.length > 0) {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || item.kind !== 'file') continue;
      if (typeof item.webkitGetAsEntry === 'function') {
        try {
          if (item.webkitGetAsEntry()?.isDirectory === true) {
            skippedDirectories += 1;
            continue;
          }
        } catch {
          // Ignore webkitGetAsEntry errors on unsupported runtimes.
        }
      }
      const file = typeof item.getAsFile === 'function' ? item.getAsFile() : null;
      if (file) files.push(file);
    }
    if (files.length > 0 || skippedDirectories > 0) {
      return { files, skippedDirectories };
    }
  }
  const fileList = transfer.files;
  if (fileList && typeof fileList.length === 'number' && fileList.length > 0) {
    for (let i = 0; i < fileList.length; i += 1) {
      const file = fileList[i];
      if (file) files.push(file);
    }
  }
  return { files, skippedDirectories };
}

function hasFilesInTransfer(transfer) {
  if (!transfer || typeof transfer !== 'object') return false;
  const types = transfer.types;
  if (types) {
    if (typeof types.includes === 'function' && types.includes('Files')) return true;
    if (typeof types.contains === 'function' && types.contains('Files')) return true;
    if (typeof types.length === 'number') {
      for (let i = 0; i < types.length; i += 1) {
        if (types[i] === 'Files') return true;
      }
    }
  }
  return Boolean(transfer.files && transfer.files.length > 0);
}

function hasSessionInTransfer(transfer) {
  if (!transfer || typeof transfer !== 'object') return false;
  const types = transfer.types;
  if (types) {
    if (typeof types.includes === 'function' && types.includes(SESSION_DRAG_MIME)) return true;
    if (typeof types.contains === 'function' && types.contains(SESSION_DRAG_MIME)) return true;
    if (typeof types.length === 'number') {
      for (let i = 0; i < types.length; i += 1) {
        if (types[i] === SESSION_DRAG_MIME) return true;
      }
    }
  }
  return false;
}

function formatAttachmentBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n >= 10 * 1024 ? 0 : 1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

function extractFileExt(name) {
  if (typeof name !== 'string') return '';
  const base = name.split(/[\\/]/).pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toUpperCase().slice(0, 8);
}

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

export function extractEditableAttachments(content) {
  const items = [];
  const list = Array.isArray(content) ? content : [];
  for (let i = 0; i < list.length; i += 1) {
    const block = list[i];
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'image' && block.attachment !== undefined) {
      const attId = block.attachment?.attachmentId || 'img';
      items.push({
        key: `${attId}:${i}`,
        kind: 'image',
        source: 'existing',
        attachment: block.attachment,
      });
    } else if (block.type === 'file' && block.attachment !== undefined) {
      const attId = block.attachment?.attachmentId || 'file';
      items.push({
        key: `file:${attId}:${i}`,
        kind: 'file',
        source: 'existing',
        attachment: block.attachment,
      });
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

const SKILL_MENU_MIN_BELOW = 190;
const SKILL_MENU_MAX_HEIGHT = 240;
const REF_MENU_MAX_HEIGHT = 300;
const SKILL_MENU_GAP = 6;

export function computeSkillMenuLayout(editorRect, viewport, options = {}) {
  if (!editorRect || !viewport) return null;
  const viewTop = Number.isFinite(viewport.top) ? viewport.top : 56;
  const viewBottom = Number.isFinite(viewport.bottom) ? viewport.bottom : (viewport.height || 768);
  const viewHeight = Number.isFinite(viewport.height) ? viewport.height : 768;
  const viewWidth = Number.isFinite(viewport.width) ? viewport.width : 1024;
  const heightCap = Number.isFinite(options?.maxHeight) ? options.maxHeight : SKILL_MENU_MAX_HEIGHT;

  const spaceBelow = Math.max(0, viewBottom - editorRect.bottom - SKILL_MENU_GAP - 8);
  const spaceAbove = Math.max(0, editorRect.top - viewTop - SKILL_MENU_GAP - 8);
  const placement = spaceBelow < SKILL_MENU_MIN_BELOW && spaceAbove >= spaceBelow ? 'top' : 'bottom';
  const available = placement === 'top' ? spaceAbove : spaceBelow;
  const maxHeight = Math.min(heightCap, Math.max(96, Math.floor(available)));
  const width = Math.max(220, Math.min(editorRect.width || 420, viewWidth - 24));
  const left = Math.max(12, Math.min(editorRect.left || 12, viewWidth - width - 12));

  if (placement === 'top') {
    return {
      placement: 'top',
      left,
      width,
      bottom: Math.max(12, viewHeight - editorRect.top + SKILL_MENU_GAP),
      maxHeight,
    };
  }
  return {
    placement: 'bottom',
    left,
    width,
    top: Math.max(12, editorRect.bottom + SKILL_MENU_GAP),
    maxHeight,
  };
}

function measureSkillMenuViewport(editorEl) {
  const winW = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const winH = typeof window !== 'undefined' ? window.innerHeight : 768;
  let top = 56;
  let bottom = winH;
  if (!editorEl || typeof editorEl.closest !== 'function') {
    return { top, bottom, width: winW, height: winH };
  }
  // Respect the composer bar below this conversation so the menu flips upward before colliding with it.
  const sideRoot = editorEl.closest('[data-dsh-side-session-id]');
  const scopeRoot = sideRoot || editorEl.closest('main') || (typeof document !== 'undefined' ? document : null);
  const composer = scopeRoot?.querySelector?.('[data-composer-seat]');
  if (composer && typeof composer.getBoundingClientRect === 'function') {
    const cRect = composer.getBoundingClientRect();
    if (cRect.height > 0 && cRect.top > top && cRect.top < bottom) {
      bottom = cRect.top;
    }
  }
  // Respect any scrollable ancestor top boundary (e.g. header bar / side-chat header).
  let parent = editorEl.parentElement;
  while (parent && parent !== document.body) {
    if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const ov = window.getComputedStyle(parent).overflowY;
      if (ov === 'auto' || ov === 'scroll') {
        const pRect = parent.getBoundingClientRect();
        if (pRect.height > 80) {
          top = Math.max(top, pRect.top);
          bottom = Math.min(bottom, pRect.bottom);
          break;
        }
      }
    }
    parent = parent.parentElement;
  }
  return { top, bottom, width: winW, height: winH };
}

export function createEditableUserMessageNodeView(React, { ctx, controller, translate, ReactDOM = null }) {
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
    const isNew = item.source === 'new';
    const attachment = item.attachment;
    const [src, setSrc] = React.useState(() => {
      if (isNew) return item.previewUrl || null;
      return typeof loadImage?.peek === 'function' ? (loadImage.peek(attachment) ?? null) : null;
    });
    const [failed, setFailed] = React.useState(false);

    React.useEffect(() => {
      if (isNew) {
        setSrc(item.previewUrl || null);
        setFailed(false);
        return undefined;
      }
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
    }, [isNew, item.previewUrl, attachment, loadImage]);

    const label = (isNew ? item.file?.name : attachment?.name) || translate('edit.imageLabel');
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

  function EditableFileChip({ item, disabled, onRemove }) {
    const isNew = item.source === 'new';
    const name = (isNew ? item.file?.name : item.attachment?.name) || translate('edit.fileLabel');
    const bytes = isNew ? item.file?.size : item.attachment?.bytes;
    const ext = extractFileExt(name);
    const sizeText = formatAttachmentBytes(bytes);
    const meta = [ext, sizeText].filter(Boolean).join(' · ');
    const removeLabel = formatLocaleTemplate(translate('edit.removeFile'), { name });

    return h('div', { className: 'dsh-side-edit-file-chip', 'data-dsh-side-edit-file': item.key, title: name },
      h('svg', {
        className: 'dsh-side-edit-file-icon',
        viewBox: '0 0 16 16',
        width: 16,
        height: 16,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M4 2.2h5.2L12.8 5.8V13a.8.8 0 0 1-.8.8H4a.8.8 0 0 1-.8-.8V3a.8.8 0 0 1 .8-.8Z' }),
      h('path', { d: 'M9 2.3V6h3.7' })),
      h('div', { className: 'dsh-side-edit-file-info' },
        h('span', { className: 'dsh-side-edit-file-name' }, name),
        meta ? h('span', { className: 'dsh-side-edit-file-meta' }, meta) : null),
      h('button', {
        type: 'button',
        className: 'dsh-side-edit-file-remove',
        disabled,
        title: translate('edit.removeFileTooltip'),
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

  function EditableNotesCapsule({
    notes, disabled, onRemoveAll, onRemoveOne, onUpdateComment,
  }) {
    const [open, setOpen] = React.useState(false);
    const [pinned, setPinned] = React.useState(false);
    const [editingKey, setEditingKey] = React.useState(null);
    const [editText, setEditText] = React.useState('');
    const [rect, setRect] = React.useState(null);
    const chipRef = React.useRef(null);
    const cardRef = React.useRef(null);
    const closeTimerRef = React.useRef(null);

    const items = Array.isArray(notes?.items) ? notes.items : [];
    const count = items.length;

    const measure = React.useCallback(() => {
      if (!chipRef.current || typeof chipRef.current.getBoundingClientRect !== 'function') return;
      const r = chipRef.current.getBoundingClientRect();
      setRect({ left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width });
    }, []);

    React.useEffect(() => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    }, []);

    React.useEffect(() => {
      if (!open) return undefined;
      measure();
      const onDown = (event) => {
        const target = event.target instanceof Node ? event.target : null;
        if (chipRef.current?.contains(target) || cardRef.current?.contains(target)) return;
        setOpen(false);
        setPinned(false);
        setEditingKey(null);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') {
          setOpen(false);
          setPinned(false);
          setEditingKey(null);
        }
      };
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', measure);
      return () => {
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', measure);
      };
    }, [open, measure]);

    React.useEffect(() => {
      if (count === 0 && open) {
        setOpen(false);
        setPinned(false);
        setEditingKey(null);
      }
    }, [count, open]);

    if (count <= 0) return null;

    const cancelClose = () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };

    const scheduleClose = () => {
      if (pinned || editingKey) return;
      cancelClose();
      closeTimerRef.current = setTimeout(() => {
        closeTimerRef.current = null;
        setOpen(false);
      }, 180);
    };

    const suffix = items.every((item) => !item.comment)
      ? translate('dock.snippetCountSuffix')
      : translate('dock.noteCountSuffix');

    const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const cardWidth = Math.min(440, Math.max(280, vw - 24));
    const cardLeft = rect ? Math.max(12, Math.min(rect.left, vw - cardWidth - 12)) : 16;
    const placeAbove = rect ? rect.top > 260 : true;
    const cardStyle = rect
      ? (placeAbove
        ? { left: `${cardLeft}px`, bottom: `${Math.max(16, vh - rect.top + 8)}px`, width: `${cardWidth}px` }
        : { left: `${cardLeft}px`, top: `${Math.min(vh - 140, rect.bottom + 8)}px`, width: `${cardWidth}px` })
      : { left: '16px', top: '16px', width: `${cardWidth}px` };

    const card = open && rect
      ? h('div', {
        ref: cardRef,
        className: 'dsh-side-dock-card dsh-side-sent-card',
        'data-dsh-side-ui': 'edit-notes-card',
        style: cardStyle,
        onMouseEnter: cancelClose,
        onMouseLeave: scheduleClose,
      },
      h('div', { className: 'dsh-side-dock-list' },
        items.map((item, idx) => {
          const isEditing = editingKey === item.key;
          return h('div', { key: item.key || idx, className: 'dsh-side-dock-item' },
            h('div', { className: 'dsh-side-dock-num' }, `${idx + 1}.`),
            h('div', { className: 'dsh-side-dock-content' },
              h('div', { className: 'dsh-side-dock-item-top' },
                h('div', { className: 'dsh-side-dock-label' },
                  item.selector ? translate('dock.htmlElement') : (item.location ? translate('dock.visualRegion') : translate('dock.selectedText')),
                  item.source ? h('span', { className: 'dsh-side-dock-source' }, item.source) : null),
                h('div', { className: 'dsh-side-dock-item-actions' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-side-icon-btn',
                    disabled,
                    title: translate('annotations.edit'),
                    'aria-label': translate('annotations.edit'),
                    onClick: () => {
                      setPinned(true);
                      setEditingKey(item.key);
                      setEditText(item.comment || '');
                    },
                  },
                  h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
                    h('path', { d: 'M11.4 2.6a1.4 1.4 0 0 1 2 2L5.6 12.4 2.5 13.5l1.1-3.1 7.8-7.8Z' }))),
                  h('button', {
                    type: 'button',
                    className: 'dsh-side-icon-btn dsh-side-icon-btn--danger',
                    disabled,
                    title: translate('annotations.delete'),
                    'aria-label': translate('annotations.delete'),
                    onClick: () => { onRemoveOne?.(item.key); },
                  },
                  h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 },
                    h('path', { d: 'M3 4.5h10M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.2' }))))),
              item.location ? h('div', { className: 'dsh-side-sent-location' }, item.location) : null,
              h('div', { className: 'dsh-side-dock-selected', style: { cursor: 'default' } }, item.selectedText),
              (isEditing || item.comment)
                ? h('div', { className: 'dsh-side-dock-label', style: { marginTop: '6px' } }, translate('dock.userComment'))
                : null,
              isEditing
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' } },
                  h('textarea', {
                    className: 'dsh-side-textarea',
                    value: editText,
                    autoFocus: true,
                    onChange: (e) => setEditText(e.target.value),
                    onKeyDown: (e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        onUpdateComment?.(item.key, editText.trim());
                        setEditingKey(null);
                      } else if (e.key === 'Escape') {
                        setEditingKey(null);
                      }
                    },
                  }),
                  h('div', { className: 'dsh-side-note-actions' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-side-btn dsh-side-btn--primary',
                      onClick: () => {
                        onUpdateComment?.(item.key, editText.trim());
                        setEditingKey(null);
                      },
                    }, translate('annotations.save')),
                    h('button', {
                      type: 'button',
                      className: 'dsh-side-btn',
                      onClick: () => setEditingKey(null),
                    }, translate('annotations.cancel'))))
                : (item.comment ? h('div', { className: 'dsh-side-dock-comment' }, item.comment) : null)));
        })))
      : null;

    const portaledCard = card && ReactDOM && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined'
      ? ReactDOM.createPortal(card, document.body)
      : card;

    return h('div', { className: 'dsh-side-edit-notes-row', 'data-dsh-side-ui': 'edit-notes-capsule' },
      h('div', {
        ref: chipRef,
        className: 'dsh-side-dock-chip dsh-side-edit-notes-chip',
        role: 'button',
        tabIndex: 0,
        'aria-expanded': String(open),
        onMouseEnter: () => {
          cancelClose();
          measure();
          setOpen(true);
        },
        onMouseLeave: scheduleClose,
        onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
        onClick: () => {
          measure();
          setPinned((prev) => {
            const next = !prev;
            setOpen(next);
            return next;
          });
        },
      },
      h('svg', {
        viewBox: '0 0 16 16', width: 15, height: 15, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, 'aria-hidden': 'true',
      },
      h('path', { d: 'M3 3.5h10a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H6.5L3 14V4.5a1 1 0 0 1 1-1Z' }),
      h('line', { x1: 5.5, y1: 6.5, x2: 10.5, y2: 6.5 }),
      h('line', { x1: 5.5, y1: 9, x2: 8.8, y2: 9 })),
      h('span', { className: 'dsh-side-dock-chip-text' }, `${count} ${suffix}`),
      h('button', {
        type: 'button',
        className: 'dsh-side-dock-chip-close',
        title: translate('dock.clearAll'),
        'aria-label': translate('dock.clearAll'),
        disabled,
        onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
        onClick: (e) => {
          e.stopPropagation();
          setOpen(false);
          setPinned(false);
          onRemoveAll?.();
        },
      }, '×')),
      portaledCard);
  }

  function ReferenceKindIcon({ kind, fileKind }) {
    if (kind === 'session') {
      return h('svg', {
        className: 'dsh-side-user-ref-icon',
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.45,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M3 3.4h10a1.2 1.2 0 0 1 1.2 1.2v6.1a1.2 1.2 0 0 1-1.2 1.2H6.4L3 14V4.6a1.2 1.2 0 0 1 1.2-1.2Z' }),
      h('line', { x1: 5.5, y1: 6.4, x2: 10.5, y2: 6.4 }),
      h('line', { x1: 5.5, y1: 8.9, x2: 8.8, y2: 8.9 }));
    }
    if (kind === 'plugin') {
      return h('svg', {
        className: 'dsh-side-user-ref-icon',
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.45,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M8 2.2 13 5v6l-5 2.8L3 11V5l5-2.8Z' }),
      h('path', { d: 'M8 7.8 13 5M8 7.8 3 5M8 7.8v6' }));
    }
    if (fileKind === 'directory') {
      return h('svg', {
        className: 'dsh-side-user-ref-icon',
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.45,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
      h('path', { d: 'M2.2 4.2a1 1 0 0 1 1-1h3l1.3 1.4h5.3a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V4.2Z' }));
    }
    return h('svg', {
      className: 'dsh-side-user-ref-icon',
      viewBox: '0 0 16 16',
      width: 14,
      height: 14,
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.45,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      'aria-hidden': 'true',
    },
    h('path', { d: 'M4 2.2h5.2L12.8 5.8V13a.8.8 0 0 1-.8.8H4a.8.8 0 0 1-.8-.8V3a.8.8 0 0 1 .8-.8Z' }),
    h('path', { d: 'M9 2.3V6h3.7' }));
  }

  function EditableSessionRefsRow({ refs, disabled, onRemove }) {
    if (!Array.isArray(refs) || refs.length === 0) return null;
    return h('div', {
      className: 'dsh-side-edit-refs',
      'data-dsh-side-ui': 'edit-session-refs',
      role: 'group',
      'aria-label': translate('edit.referencedSessions'),
    }, refs.map((ref) => {
      const isPlugin = ref.kind === 'plugin' || (Boolean(ref.packageName) && !ref.sessionId);
      const refId = isPlugin ? (ref.packageName || ref.id) : (ref.sessionId || ref.id);
      const refKey = `${isPlugin ? 'plugin' : 'session'}:${refId}`;
      const removeLabel = formatLocaleTemplate(
        translate(isPlugin ? 'edit.removePluginRef' : 'edit.removeSessionRef'),
        { name: ref.label },
      );
      const tooltip = isPlugin ? `@${ref.label} (${refId})` : `@${ref.label}`;
      return h('span', {
        key: refKey,
        className: `dsh-side-edit-ref-chip${isPlugin ? ' dsh-side-edit-ref-chip--plugin' : ''}`,
        'data-dsh-side-edit-ref': refId,
        'data-dsh-side-edit-ref-kind': isPlugin ? 'plugin' : 'session',
        title: tooltip,
      },
      h(ReferenceKindIcon, { kind: isPlugin ? 'plugin' : 'session' }),
      h('span', { className: 'dsh-side-edit-ref-label' }, ref.label),
      h('button', {
        type: 'button',
        className: 'dsh-side-edit-ref-remove',
        disabled,
        title: translate(isPlugin ? 'edit.removePluginRefTooltip' : 'edit.removeSessionRefTooltip'),
        'aria-label': removeLabel,
        onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
        onClick: () => onRemove?.(ref),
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
    }));
  }

  function SkillEditorTextarea({
    sessionId, draft, keptImages, attachments, editNotes, loadImage,
    sessionRefs, knownSessionRefs, onRememberSessionRef, onRemoveSessionRef, onReportError,
    onRemoveImage, onRemoveAttachment, onAddFiles, onRemoveAllNotes, onRemoveNote, onUpdateNoteComment,
    onChange, onCancel, onSave, disabled, canSave, error,
    diskChanges, notifyLlm, onToggleNotify,
  }) {
    const editorRef = React.useRef(null);
    const textareaRef = React.useRef(null);
    const fileInputRef = React.useRef(null);
    const listRef = React.useRef(null);
    const pickerRef = React.useRef(null);
    const refPickerRef = React.useRef(null);
    const dragDepthRef = React.useRef(0);
    const composing = React.useRef(false);
    const lastSelection = React.useRef(null);
    const pendingCaret = React.useRef(null);
    const [menu, setMenu] = React.useState({ status: 'closed', items: [], index: 0 });
    const [refMenu, setRefMenu] = React.useState({
      status: 'closed',
      trigger: '@',
      filter: 'all',
      query: '',
      quoted: false,
      items: [],
      allItems: [],
      counts: { all: 0, sessions: 0, files: 0, plugins: 0 },
      index: 0,
      loading: false,
    });
    const [dragMode, setDragMode] = React.useState('');
    const [menuLayout, setMenuLayout] = React.useState(null);
    const listId = `dsh-side-edit-skills-${React.useId()}`;
    const refListId = `${listId}-refs`;
    const hintId = `${listId}-hint`;
    const hasSkillOptions = menu.status === 'ready' && menu.items.length > 0;
    const skillStatusKey = menu.status === 'loading' ? 'edit.skillLoading'
      : menu.status === 'error' ? 'edit.skillError'
        : menu.status === 'ready' && !hasSkillOptions ? 'edit.skillEmpty' : null;
    const skillMenuOpen = hasSkillOptions || Boolean(skillStatusKey);

    const hasRefOptions = refMenu.status !== 'closed' && Array.isArray(refMenu.items) && refMenu.items.length > 0;
    const refStatusKey = refMenu.status === 'loading' && !hasRefOptions ? 'edit.refLoading'
      : refMenu.status === 'error' ? 'edit.refError'
        : refMenu.status === 'ready' && !hasRefOptions ? 'edit.refEmpty' : null;
    const refMenuOpen = refMenu.status !== 'closed' && (hasRefOptions || Boolean(refStatusKey));
    const activeTrigger = refMenuOpen ? '@' : (skillMenuOpen ? '/' : null);
    const menuOpen = Boolean(activeTrigger);
    const dragActive = Boolean(dragMode);

    const attachmentList = Array.isArray(attachments)
      ? attachments
      : (Array.isArray(keptImages) ? keptImages.map((item) => ({ ...item, kind: 'image', source: 'existing' })) : []);
    const removeAttachment = onRemoveAttachment || onRemoveImage;
    const activeSessionRefList = Array.isArray(sessionRefs) ? sessionRefs : [];
    const knownSessionRefList = Array.isArray(knownSessionRefs) ? knownSessionRefs : activeSessionRefList;

    function placeCaret(el, caret) {
      // Focus/selection changes made by the editor itself must not open suggestions.
      lastSelection.current = { text: el.value, start: caret, end: caret };
      el.focus({ preventScroll: true });
      el.setSelectionRange(caret, caret);
    }

    React.useLayoutEffect(() => {
      const picker = createEditSkillPicker(ctx, sessionId, setMenu);
      const refPicker = createEditReferencePicker(ctx, sessionId, setRefMenu, {
        translate,
        isHiddenSideChat: (sid) => controller.isKnownSideChat(sid),
      });
      pickerRef.current = picker;
      refPickerRef.current = refPicker;
      const el = textareaRef.current;
      placeCaret(el, el.value.length);
      return () => {
        picker.dispose();
        pickerRef.current = null;
        refPicker.dispose();
        refPickerRef.current = null;
      };
    }, [sessionId]);

    React.useLayoutEffect(() => {
      // Wait for React to commit the picked text before restoring its insertion point.
      if (pendingCaret.current !== null) {
        const req = typeof pendingCaret.current === 'number'
          ? { caret: pendingCaret.current, retrack: false }
          : pendingCaret.current;
        pendingCaret.current = null;
        const el = textareaRef.current;
        if (el) {
          if (req.retrack) {
            lastSelection.current = null;
            el.focus({ preventScroll: true });
            el.setSelectionRange(req.caret, req.caret);
            trackSelection(el);
          } else {
            placeCaret(el, req.caret);
          }
        }
      }
    }, [draft, menu.status, refMenu.status]);

    React.useLayoutEffect(() => {
      const list = listRef.current;
      if (!list) return;
      const row = list.querySelector('[aria-selected="true"]') || list.children[activeTrigger === '@' ? refMenu.index : menu.index];
      if (!row) return;
      // Scroll only this list, never the conversation containing it.
      const top = row.offsetTop;
      const bottom = top + row.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
    }, [activeTrigger, menu.items, menu.index, refMenu.items, refMenu.index]);

    React.useLayoutEffect(() => {
      if (!menuOpen) {
        setMenuLayout(null);
        return undefined;
      }
      const measure = () => {
        const el = editorRef.current;
        if (!el || typeof el.getBoundingClientRect !== 'function') return;
        const rect = el.getBoundingClientRect();
        const viewport = measureSkillMenuViewport(el);
        setMenuLayout(computeSkillMenuLayout(
          rect,
          viewport,
          activeTrigger === '@' ? { maxHeight: REF_MENU_MAX_HEIGHT } : undefined,
        ));
      };
      measure();
      if (typeof window === 'undefined' || typeof document === 'undefined') return undefined;
      window.addEventListener('resize', measure);
      document.addEventListener('scroll', measure, true);
      return () => {
        window.removeEventListener('resize', measure);
        document.removeEventListener('scroll', measure, true);
      };
    }, [menuOpen, activeTrigger, draft, menu.items.length, refMenu.items.length, refMenu.filter]);

    function trackSelection(el) {
      if (disabled || composing.current || !el.matches(':focus')) return;
      const { value: text, selectionStart: start, selectionEnd: end } = el;
      const last = lastSelection.current;
      if (last && last.text === text && last.start === start && last.end === end) return;
      lastSelection.current = { text, start, end };
      if (editReferenceHit(text, start, end)) {
        pickerRef.current?.dismiss();
        refPickerRef.current?.track(text, start, end);
        return;
      }
      refPickerRef.current?.track(text, start, end);
      pickerRef.current?.track(text, start, end);
    }

    function pick(index) {
      const el = textareaRef.current;
      if (!el || disabled || composing.current) return false;
      const result = pickerRef.current?.pick(index, el.value, el.selectionStart, el.selectionEnd);
      if (!result) return false;
      pendingCaret.current = { caret: result.caret, retrack: false };
      onChange(result.text);
      return true;
    }

    function pickReference(index, action = 'pick') {
      const el = textareaRef.current;
      if (!el || disabled || composing.current) return false;
      const result = refPickerRef.current?.pick(index, el.value, el.selectionStart, el.selectionEnd, {
        action,
        activeRefs: activeSessionRefList,
        knownRefs: knownSessionRefList,
      });
      if (!result) return false;
      if (result.kind === 'limit-exceeded') {
        const key = result.refKind === 'plugin' ? 'edit.refPluginLimitError' : 'edit.refLimitError';
        onReportError?.(formatLocaleTemplate(translate(key), { max: result.max }));
        return true;
      }
      if ((result.kind === 'session' || result.kind === 'plugin') && result.ref) {
        onRememberSessionRef?.(result.ref);
      }
      pendingCaret.current = {
        caret: result.caret,
        retrack: result.kind === 'drill',
      };
      onChange(result.text);
      return true;
    }

    function insertDroppedSession(draggedId) {
      if (!draggedId || disabled) return;
      if (draggedId === sessionId) {
        onReportError?.(translate('edit.refSelfError'));
        return;
      }
      const activeSessions = activeSessionRefList.filter((ref) => ref && ref.kind !== 'plugin' && !ref.packageName);
      const alreadyActive = activeSessions.some((ref) => ref.sessionId === draggedId);
      if (!alreadyActive && activeSessions.length >= MAX_EDIT_SESSION_REFERENCES) {
        onReportError?.(formatLocaleTemplate(translate('edit.refLimitError'), { max: MAX_EDIT_SESSION_REFERENCES }));
        return;
      }
      const summary = ctx?.sessions?.list?.getSnapshot?.()?.byId?.[draggedId];
      const ref = allocateSessionRefLabel(knownSessionRefList, draggedId, summary?.title || draggedId);
      onRememberSessionRef?.(ref);
      const el = textareaRef.current;
      const text = el ? el.value : draft;
      const start = el && typeof el.selectionStart === 'number' ? el.selectionStart : text.length;
      const end = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
      const before = text.slice(0, start);
      const after = text.slice(end);
      const leadingSpace = before && !/\s$/.test(before) ? ' ' : '';
      const token = `${leadingSpace}@${ref.label}`;
      const suffix = after.startsWith(' ') ? after : ` ${after}`;
      pendingCaret.current = { caret: before.length + token.length + 1, retrack: false };
      onChange(before + token + suffix);
    }

    function triggerReferencePickerFromToolbar() {
      if (disabled) return;
      const el = textareaRef.current;
      if (!el) return;
      const text = el.value;
      const start = typeof el.selectionStart === 'number' ? el.selectionStart : text.length;
      const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
      if (editReferenceHit(text, start, end)) {
        lastSelection.current = null;
        el.focus({ preventScroll: true });
        trackSelection(el);
        return;
      }
      const before = text.slice(0, start);
      const after = text.slice(end);
      const leadingSpace = before && !/\s$/.test(before) ? ' ' : '';
      const insertion = `${leadingSpace}@`;
      const nextText = before + insertion + after;
      const nextCaret = before.length + insertion.length;
      pendingCaret.current = { caret: nextCaret, retrack: true };
      onChange(nextText);
    }

    function save() {
      if (disabled || composing.current || !canSave) return;
      pickerRef.current?.dismiss();
      refPickerRef.current?.dismiss();
      void onSave();
    }

    function handleKeyDown(e) {
      if (disabled) return;
      if (refMenu.status !== 'closed') {
        switch (editReferenceKeyAction(e, refMenu, composing.current)) {
          case 'save': save(); break;
          case 'cancel': onCancel(); break;
          case 'dismiss': refPickerRef.current?.dismiss(); break;
          case 'previous': refPickerRef.current?.move(-1); break;
          case 'next': refPickerRef.current?.move(1); break;
          case 'drill': if (!pickReference(refMenu.index, 'drill')) return; break;
          case 'pick': if (!pickReference(refMenu.index, 'pick')) return; break;
          case 'wait': break;
          default: return;
        }
        e.preventDefault();
        e.stopPropagation();
        return;
      }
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

    function handlePaste(e) {
      if (disabled || typeof onAddFiles !== 'function') return;
      const { files, skippedDirectories } = extractFilesFromDataTransfer(e.clipboardData);
      if (files.length === 0 && skippedDirectories === 0) return;
      e.preventDefault();
      e.stopPropagation();
      onAddFiles(files, { skippedDirectories });
    }

    function handleDragEnter(e) {
      if (disabled) return;
      const isSession = hasSessionInTransfer(e.dataTransfer);
      const isFiles = typeof onAddFiles === 'function' && hasFilesInTransfer(e.dataTransfer);
      if (!isSession && !isFiles) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setDragMode(isSession ? 'session' : 'files');
    }

    function handleDragOver(e) {
      if (disabled) return;
      const isSession = hasSessionInTransfer(e.dataTransfer);
      const isFiles = typeof onAddFiles === 'function' && hasFilesInTransfer(e.dataTransfer);
      if (!isSession && !isFiles) return;
      e.preventDefault();
      if (e.dataTransfer) {
        try { e.dataTransfer.dropEffect = 'copy'; } catch { /* ignore */ }
      }
    }

    function handleDragLeave(e) {
      if (!dragActive && dragDepthRef.current <= 0) return;
      e.preventDefault();
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDragMode('');
      }
    }

    function handleDrop(e) {
      dragDepthRef.current = 0;
      setDragMode('');
      if (disabled) return;
      const draggedSessionId = typeof e.dataTransfer?.getData === 'function'
        ? e.dataTransfer.getData(SESSION_DRAG_MIME)
        : '';
      if (draggedSessionId) {
        e.preventDefault();
        e.stopPropagation();
        insertDroppedSession(draggedSessionId);
        return;
      }
      if (typeof onAddFiles !== 'function') return;
      const { files, skippedDirectories } = extractFilesFromDataTransfer(e.dataTransfer);
      if (files.length === 0 && skippedDirectories === 0) return;
      e.preventDefault();
      e.stopPropagation();
      onAddFiles(files, { skippedDirectories });
      textareaRef.current?.focus({ preventScroll: true });
    }

    function handleFileInputChange(e) {
      const input = e.currentTarget;
      const list = input?.files ? Array.from(input.files) : [];
      if (input) input.value = '';
      if (list.length > 0 && typeof onAddFiles === 'function') {
        onAddFiles(list, { skippedDirectories: 0 });
      }
      textareaRef.current?.focus({ preventScroll: true });
    }

    const popoverStyle = menuLayout
      ? {
        position: 'fixed',
        left: `${menuLayout.left}px`,
        width: `${menuLayout.width}px`,
        ...(menuLayout.placement === 'top'
          ? { bottom: `${menuLayout.bottom}px` }
          : { top: `${menuLayout.top}px` }),
      }
      : undefined;

    const refCounts = refMenu.counts || { all: 0, sessions: 0, files: 0, plugins: 0 };
    const showRefTabs = !refMenu.quoted && (refCounts.sessions > 0 || refCounts.files > 0 || refCounts.plugins > 0);
    const refListMaxHeight = menuLayout
      ? Math.max(88, menuLayout.maxHeight - (showRefTabs ? 34 : 0))
      : undefined;
    const refTabs = [
      { key: 'all', label: translate('edit.refTabAll'), count: refCounts.all },
      { key: 'sessions', label: translate('edit.refTabSessions'), count: refCounts.sessions },
      { key: 'files', label: translate('edit.refTabFiles'), count: refCounts.files },
      ...(refCounts.plugins > 0 || refMenu.filter === 'plugins'
        ? [{ key: 'plugins', label: translate('edit.refTabPlugins'), count: refCounts.plugins }]
        : []),
    ];

    const popoverContent = activeTrigger === '@'
      ? h('div', {
        className: `dsh-side-user-skill-popover dsh-side-user-ref-popover${menuLayout ? ` dsh-side-user-skill-popover--${menuLayout.placement}` : ''}`,
        'data-dsh-side-ui': 'edit-reference-popover',
        'data-placement': menuLayout?.placement || 'bottom',
        style: popoverStyle,
      },
      showRefTabs
        ? h('div', { className: 'dsh-side-user-ref-tabs', role: 'tablist', 'aria-label': translate('edit.refList') },
          refTabs.map((tab) => h('button', {
            key: tab.key,
            type: 'button',
            role: 'tab',
            'aria-selected': refMenu.filter === tab.key,
            className: `dsh-side-user-ref-tab${refMenu.filter === tab.key ? ' dsh-side-user-ref-tab--active' : ''}`,
            onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
            onClick: () => refPickerRef.current?.setFilter(tab.key),
          },
          h('span', null, tab.label),
          h('span', { className: 'dsh-side-user-ref-tab-count' }, String(tab.count)))))
        : null,
      refStatusKey ? h('div', { className: 'dsh-side-user-skill-status', role: 'status' }, translate(refStatusKey)) : null,
      hasRefOptions
        ? h('div', {
          ref: listRef,
          id: refListId,
          className: 'dsh-side-user-skill-list dsh-side-user-ref-list',
          style: refListMaxHeight ? { maxHeight: `${refListMaxHeight}px` } : undefined,
          role: 'listbox',
          'aria-label': translate('edit.refList'),
        }, refMenu.items.map((item, index) => {
          const prev = index > 0 ? refMenu.items[index - 1] : null;
          const showSection = refMenu.filter === 'all' && item.sectionLabel && item.section !== prev?.section;
          const selected = index === refMenu.index;
          return h(React.Fragment, { key: item.key },
            showSection
              ? h('div', { className: 'dsh-side-user-ref-section', role: 'presentation' }, item.sectionLabel)
              : null,
            h('div', {
              id: `${refListId}-${index}`,
              'data-option-index': String(index),
              className: 'dsh-side-user-skill-option dsh-side-user-ref-option',
              role: 'option',
              'aria-selected': selected,
              onMouseMove: () => { if (!selected) refPickerRef.current?.highlight(index); },
              onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
              onClick: () => pickReference(index, 'pick'),
            },
            h(ReferenceKindIcon, { kind: item.kind, fileKind: item.fileKind }),
            h('span', { className: 'dsh-side-user-ref-name', title: item.name }, item.name),
            item.alias
              ? h('span', { className: 'dsh-side-user-ref-alias', title: item.alias }, item.alias)
              : null,
            item.description
              ? h('span', { className: 'dsh-side-user-ref-meta', title: item.description }, item.description)
              : null,
            item.drill
              ? h('span', { className: 'dsh-side-user-ref-drill-wrap' },
                h('kbd', { className: 'dsh-side-user-ref-drill-key', 'aria-hidden': 'true' }, 'Tab'),
                h('button', {
                  type: 'button',
                  className: 'dsh-side-user-ref-drill-btn',
                  title: translate('edit.refDrillTooltip'),
                  'aria-label': translate('edit.refDrillTooltip'),
                  onPointerDown: (e) => {
                    if (e.button === 0) e.preventDefault();
                    e.stopPropagation();
                  },
                  onClick: (e) => {
                    e.stopPropagation();
                    pickReference(index, 'drill');
                  },
                },
                h('svg', {
                  viewBox: '0 0 12 12',
                  width: 11,
                  height: 11,
                  fill: 'none',
                  stroke: 'currentColor',
                  strokeWidth: 1.6,
                  strokeLinecap: 'round',
                  strokeLinejoin: 'round',
                  'aria-hidden': 'true',
                },
                h('path', { d: 'M4.5 2.5 8 6l-3.5 3.5' }))))
              : null));
        }))
        : null)
      : (activeTrigger === '/'
        ? h('div', {
          className: `dsh-side-user-skill-popover${menuLayout ? ` dsh-side-user-skill-popover--${menuLayout.placement}` : ''}`,
          'data-dsh-side-ui': 'edit-skill-popover',
          'data-placement': menuLayout?.placement || 'bottom',
          style: popoverStyle,
        },
        skillStatusKey ? h('div', { className: 'dsh-side-user-skill-status', role: 'status' }, translate(skillStatusKey)) : null,
        hasSkillOptions ? h('div', {
          ref: listRef,
          id: listId,
          className: 'dsh-side-user-skill-list',
          style: menuLayout ? { maxHeight: `${menuLayout.maxHeight}px` } : undefined,
          role: 'listbox',
          'aria-label': translate('edit.skillList'),
        }, menu.items.map((item, index) => {
          const isUserOnly = item.modelInvocable === false;
          const descText = isUserOnly
            ? (item.description ? `${translate('edit.skillUserOnly')} · ${item.description}` : translate('edit.skillUserOnly'))
            : (item.description || '');
          return h('div', {
            key: item.name, id: `${listId}-${index}`, className: 'dsh-side-user-skill-option',
            role: 'option', 'aria-selected': index === menu.index,
            onMouseMove: () => { if (index !== menu.index) pickerRef.current?.highlight(index); },
            // Keep the textarea's focus and live selection through the ensuing click.
            onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
            onClick: () => pick(index),
          },
          h('div', { className: 'dsh-side-user-skill-head' },
            h('span', null, `/${item.name}`),
            isUserOnly ? h('span', { className: 'dsh-side-user-skill-badge' }, translate('edit.skillUserOnly')) : null),
          item.description
            ? h('span', { className: 'dsh-side-user-skill-description', title: descText }, item.description)
            : null);
        })) : null)
        : null);

    const renderedPopover = popoverContent
      && menuLayout
      && ReactDOM
      && typeof ReactDOM.createPortal === 'function'
      && typeof document !== 'undefined'
      ? ReactDOM.createPortal(popoverContent, document.body)
      : popoverContent;

    const activeControlsId = activeTrigger === '@'
      ? (hasRefOptions ? refListId : undefined)
      : (hasSkillOptions ? listId : undefined);
    const activeDescendantId = activeTrigger === '@'
      ? (hasRefOptions ? `${refListId}-${refMenu.index}` : undefined)
      : (hasSkillOptions ? `${listId}-${menu.index}` : undefined);

    return h('div', {
      ref: editorRef,
      className: `dsh-side-user-editor${dragActive ? ' dsh-side-user-editor--dragover' : ''}`,
      onPaste: handlePaste,
      onDragEnter: handleDragEnter,
      onDragOver: handleDragOver,
      onDragLeave: handleDragLeave,
      onDrop: handleDrop,
    },
    h('input', {
      ref: fileInputRef,
      type: 'file',
      multiple: true,
      style: { display: 'none' },
      'aria-hidden': 'true',
      tabIndex: -1,
      onChange: handleFileInputChange,
    }),
    dragActive
      ? h('div', { className: 'dsh-side-edit-drop-banner', role: 'status' },
        translate(dragMode === 'session' ? 'edit.dropSessionHint' : 'edit.dropHint'))
      : null,
    editNotes && Array.isArray(editNotes.items) && editNotes.items.length > 0
      ? h(EditableNotesCapsule, {
        notes: editNotes,
        disabled,
        onRemoveAll: onRemoveAllNotes,
        onRemoveOne: onRemoveNote,
        onUpdateComment: onUpdateNoteComment,
      })
      : null,
    h(EditableSessionRefsRow, {
      refs: activeSessionRefList,
      disabled,
      onRemove: onRemoveSessionRef,
    }),
    attachmentList.length > 0
      ? h('div', {
        className: 'dsh-side-edit-images',
        role: 'group',
        'aria-label': translate('edit.attachedItems'),
      }, attachmentList.map((item) => (
        item.kind === 'file'
          ? h(EditableFileChip, {
            key: item.key,
            item,
            disabled,
            onRemove: removeAttachment,
          })
          : h(EditableImageThumb, {
            key: item.key,
            item,
            loadImage,
            disabled,
            onRemove: removeAttachment,
          })
      )))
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
      'aria-controls': activeControlsId,
      'aria-activedescendant': activeDescendantId,
      'aria-describedby': hintId,
      onChange: (e) => {
        onChange(e.currentTarget.value);
        trackSelection(e.currentTarget);
      },
      onSelect: (e) => trackSelection(e.currentTarget),
      onCompositionStart: () => {
        composing.current = true;
        pickerRef.current?.dismiss();
        refPickerRef.current?.dismiss();
      },
      onCompositionEnd: (e) => {
        composing.current = false;
        trackSelection(e.currentTarget);
      },
      onBlur: () => {
        pickerRef.current?.dismiss();
        refPickerRef.current?.dismiss();
      },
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
      h('div', { className: 'dsh-side-user-editor-tools' },
        h('button', {
          type: 'button',
          className: 'dsh-side-edit-attach-btn',
          disabled,
          title: translate('edit.addAttachmentTooltip'),
          'aria-label': translate('edit.addAttachmentTooltip'),
          onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
          onClick: () => {
            if (!disabled) fileInputRef.current?.click();
          },
        },
        h('svg', {
          viewBox: '0 0 16 16',
          width: 14,
          height: 14,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
        },
        h('path', { d: 'M13.2 7.4 7.9 12.7a3.4 3.4 0 0 1-4.8-4.8l5.7-5.7a2.2 2.2 0 1 1 3.1 3.1L6.2 11a1 1 0 0 1-1.4-1.4l4.9-4.9' })),
        h('span', null, translate('edit.addAttachment'))),
        h('button', {
          type: 'button',
          className: 'dsh-side-edit-attach-btn',
          disabled,
          title: translate('edit.addReferenceTooltip'),
          'aria-label': translate('edit.addReferenceTooltip'),
          onPointerDown: (e) => { if (e.button === 0) e.preventDefault(); },
          onClick: triggerReferencePickerFromToolbar,
        },
        h('span', { className: 'dsh-side-edit-at-glyph', 'aria-hidden': 'true' }, '@'),
        h('span', null, translate('edit.addReference'))),
        h('span', { id: hintId, className: 'dsh-side-user-editor-hint' }, translate('edit.skillHint'))),
      h('div', { className: 'dsh-side-user-editor-actions' },
        h('button', {
          type: 'button', className: 'dsh-side-btn', disabled, onClick: onCancel,
        }, translate('edit.cancel')),
        h('button', {
          type: 'button', className: 'dsh-side-btn dsh-side-btn--primary',
          disabled: disabled || !canSave, onClick: save,
        }, disabled ? translate('edit.sending') : translate('edit.saveAndSend')))),
    renderedPopover);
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
    const [editNotes, setEditNotes] = React.useState(null);
    const [editAttachments, setEditAttachments] = React.useState([]);
    const [knownSessionRefs, setKnownSessionRefs] = React.useState([]);
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState('');
    const [copied, setCopied] = React.useState(false);
    const [diskChanges, setDiskChanges] = React.useState(null);
    const [notifyLlm, setNotifyLlm] = React.useState(true);
    const restoreEditFocus = React.useRef(false);
    const newItemSeqRef = React.useRef(0);
    const objectUrlsRef = React.useRef(new Map());
    const editButtonRef = React.useCallback((button) => {
      if (button && restoreEditFocus.current) {
        restoreEditFocus.current = false;
        button.focus({ preventScroll: true });
      }
    }, []);

    const revokeObjectUrlForKey = React.useCallback((key) => {
      const url = objectUrlsRef.current.get(key);
      if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(url); } catch { /* ignore */ }
      }
      objectUrlsRef.current.delete(key);
    }, []);

    const revokeAllObjectUrls = React.useCallback(() => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        for (const url of objectUrlsRef.current.values()) {
          try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        }
      }
      objectUrlsRef.current.clear();
    }, []);

    React.useEffect(() => () => {
      revokeAllObjectUrls();
    }, [revokeAllObjectUrls]);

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
    const initialAttachments = React.useMemo(() => extractEditableAttachments(data.content), [data.content]);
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
    const activeSessionRefs = React.useMemo(
      () => findActiveEditSessionRefs(draft, knownSessionRefs, sessionId),
      [draft, knownSessionRefs, sessionId],
    );

    const startEditing = () => {
      if (running) {
        setError(translate('edit.busyError'));
        return;
      }
      revokeAllObjectUrls();
      const raw = parts.text || '';
      const extracted = extractEditableNotesBlock(raw);
      const targetSeq = typeof data.seq === 'number' ? data.seq : (typeof node?.anchorSeq === 'number' ? node.anchorSeq : undefined);
      const restoredRefs = extractInitialEditSessionRefs(ctx, sessionId, targetSeq, extracted.bodyText, data.referenceLabels);
      setEditNotes(extracted.notes);
      setKnownSessionRefs(restoredRefs.refs);
      setDraft(restoredRefs.text);
      setEditAttachments(initialAttachments);
      setError('');
      setDiskChanges(null);
      setNotifyLlm(true);
      setEditing(true);
    };

    const handleCancel = () => {
      restoreEditFocus.current = true;
      revokeAllObjectUrls();
      setEditing(false);
      setEditNotes(null);
      setEditAttachments([]);
      setKnownSessionRefs([]);
      setDiskChanges(null);
      setError('');
    };

    const handleRemoveAllNotes = () => {
      setEditNotes(null);
      if (error) setError('');
    };

    const handleRemoveNote = (noteKey) => {
      setEditNotes((prev) => {
        if (!prev || !Array.isArray(prev.items)) return null;
        const nextItems = prev.items.filter((item) => item.key !== noteKey);
        if (nextItems.length === 0) return null;
        return { ...prev, items: nextItems, count: nextItems.length, dirty: true };
      });
      if (error) setError('');
    };

    const handleUpdateNoteComment = (noteKey, nextComment) => {
      setEditNotes((prev) => {
        if (!prev || !Array.isArray(prev.items)) return prev;
        const nextItems = prev.items.map((item) => (
          item.key === noteKey ? { ...item, comment: nextComment } : item
        ));
        return { ...prev, items: nextItems, dirty: true };
      });
    };

    const handleRemoveAttachment = (itemKey) => {
      revokeObjectUrlForKey(itemKey);
      setEditAttachments((prev) => prev.filter((item) => item.key !== itemKey));
      if (error) setError('');
    };

    const handleRememberSessionRef = (ref) => {
      if (!ref) return;
      const refKind = ref.kind === 'plugin' || (Boolean(ref.packageName) && !ref.sessionId) ? 'plugin' : 'session';
      const refId = refKind === 'plugin' ? (ref.packageName || ref.id) : (ref.sessionId || ref.id);
      if (!refId) return;
      const refKey = `${refKind}:${refId}`;
      setKnownSessionRefs((prev) => {
        const keyOf = (item) => {
          if (!item) return '';
          const k = item.kind === 'plugin' || (Boolean(item.packageName) && !item.sessionId) ? 'plugin' : 'session';
          return `${k}:${k === 'plugin' ? (item.packageName || item.id) : (item.sessionId || item.id)}`;
        };
        if (prev.some((item) => keyOf(item) === refKey && item.label === ref.label)) return prev;
        return [...prev.filter((item) => keyOf(item) !== refKey), ref];
      });
    };

    const handleRemoveSessionRef = (ref) => {
      setDraft((prev) => removeSessionRefFromDraft(prev, ref));
      if (error) setError('');
    };

    const handleAddFiles = (files, meta = {}) => {
      const list = Array.isArray(files) ? files.filter(Boolean) : [];
      if (list.length === 0) {
        if (meta.skippedDirectories > 0) {
          setError(translate('edit.directoryUnsupported'));
        }
        return;
      }
      const nextItems = [];
      for (const file of list) {
        newItemSeqRef.current += 1;
        const seq = newItemSeqRef.current;
        const mediaType = inferEditableImageMediaType(file);
        if (mediaType) {
          const key = `new-img:${seq}`;
          let previewUrl = '';
          if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
            try {
              previewUrl = URL.createObjectURL(file);
              objectUrlsRef.current.set(key, previewUrl);
            } catch {
              previewUrl = '';
            }
          }
          nextItems.push({
            key,
            kind: 'image',
            source: 'new',
            file,
            mediaType,
            previewUrl,
          });
        } else {
          nextItems.push({
            key: `new-file:${seq}`,
            kind: 'file',
            source: 'new',
            file,
          });
        }
      }
      if (nextItems.length > 0) {
        setEditAttachments((prev) => [...prev, ...nextItems]);
        if (error) setError('');
      }
    };

    const handleSaveAndSend = async () => {
      if (busy) return;
      const serialized = serializeEditSessionRefs(draft, knownSessionRefs, sessionId);
      if (serialized.referencedSessionIds.length > MAX_EDIT_SESSION_REFERENCES) {
        setError(formatLocaleTemplate(translate('edit.refLimitError'), { max: MAX_EDIT_SESSION_REFERENCES }));
        return;
      }
      if (Array.isArray(serialized.referencedPluginPackages) && serialized.referencedPluginPackages.length > MAX_EDIT_PLUGIN_REFERENCES) {
        setError(formatLocaleTemplate(translate('edit.refPluginLimitError'), { max: MAX_EDIT_PLUGIN_REFERENCES }));
        return;
      }
      const combined = combineEditableNotesAndDraft(editNotes, serialized.text);
      if (!combined.trim() && editAttachments.length === 0) return;
      if (running) {
        setError(translate('edit.busyError'));
        return;
      }
      setBusy(true);
      setError('');
      try {
        const targetSeq = typeof data.seq === 'number' ? data.seq : (typeof node?.anchorSeq === 'number' ? node.anchorSeq : undefined);
        const targetTurn = resolveTurnNumber(node);
        const existingImages = editAttachments
          .filter((item) => item.kind === 'image' && item.source === 'existing')
          .map((item) => item.attachment);
        const outgoingAttachments = editAttachments.map((item) => (
          item.source === 'new'
            ? {
              kind: item.kind,
              source: 'new',
              file: item.file,
              ...(item.mediaType ? { mediaType: item.mediaType } : {}),
            }
            : {
              kind: item.kind,
              source: 'existing',
              attachment: item.attachment,
            }
        ));
        await controller.rewindAndResend(sessionId, {
          targetSeq,
          targetTurn,
          newText: combined,
          notifyLlm,
          keptImages: existingImages,
          attachments: outgoingAttachments,
        });
        revokeAllObjectUrls();
        setEditing(false);
        setEditNotes(null);
        setEditAttachments([]);
        setKnownSessionRefs([]);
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
      const keptImageItems = editAttachments.filter((item) => item.kind === 'image' && item.source === 'existing');
      const hasNotes = Boolean(editNotes && Array.isArray(editNotes.items) && editNotes.items.length > 0);
      return h('div', { className: 'dsh-side-user-row', 'data-dsh-side-ui': 'user-message-editor' },
        h(SkillEditorTextarea, {
          key: sessionId,
          sessionId,
          draft,
          keptImages: keptImageItems,
          attachments: editAttachments,
          editNotes,
          sessionRefs: activeSessionRefs,
          knownSessionRefs,
          onRememberSessionRef: handleRememberSessionRef,
          onRemoveSessionRef: handleRemoveSessionRef,
          onReportError: setError,
          loadImage,
          error,
          disabled: busy,
          canSave: Boolean(draft.trim() || hasNotes || editAttachments.length > 0),
          diskChanges,
          notifyLlm,
          onToggleNotify: setNotifyLlm,
          onRemoveImage: handleRemoveAttachment,
          onRemoveAttachment: handleRemoveAttachment,
          onAddFiles: handleAddFiles,
          onRemoveAllNotes: handleRemoveAllNotes,
          onRemoveNote: handleRemoveNote,
          onUpdateNoteComment: handleUpdateNoteComment,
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
        !readOnly && isLatestUserTurn && (parts.text || initialAttachments.length > 0)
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
