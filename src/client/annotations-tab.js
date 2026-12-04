import { formatBatchReviewPrompt, formatSingleAnnotationPrompt } from '../shared/review-formatter.js';
import { resolveActiveLocaleCode } from './api-client.js';

function formatRelativeTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function createAnnotationsTab(React, { ctx, controller, highlights, translate }) {
  const h = React.createElement;

  return function AnnotationsTab({ sessionId: hostSessionId }) {
    const activeSessionId = hostSessionId || ctx.sidebarRight?.mounted?.getSnapshot?.() || null;
    const [tick, setTick] = React.useState(0);
    const [filter, setFilter] = React.useState('open');
    const [editingId, setEditingId] = React.useState(null);
    const [editText, setEditText] = React.useState('');
    const [editError, setEditError] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const [busyId, setBusyId] = React.useState(null);
    const [sending, setSending] = React.useState(false);

    React.useEffect(() => {
      const unsub = controller.subscribe(() => setTick((v) => v + 1));
      const unsubLocale = typeof ctx.locale?.subscribe === 'function'
        ? ctx.locale.subscribe(() => setTick((v) => v + 1))
        : () => {};
      if (activeSessionId) void controller.refresh(activeSessionId);
      return () => {
        unsub();
        unsubLocale();
      };
    }, [activeSessionId]);

    void tick;

    const showNotice = (msg) => {
      setNotice(msg);
      setTimeout(() => {
        setNotice((cur) => (cur === msg ? '' : cur));
      }, 3000);
    };

    const localeLang = resolveActiveLocaleCode(ctx);
    const bundle = activeSessionId ? controller.getBundle(activeSessionId) : { annotations: [], parentAnnotations: [], sideChats: [] };
    const seenIds = new Set();
    const combined = [];
    for (const item of bundle.annotations) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        combined.push({ ...item, _fromParent: false });
      }
    }
    for (const item of bundle.parentAnnotations) {
      if (!seenIds.has(item.id)) {
        seenIds.add(item.id);
        combined.push({ ...item, _fromParent: true });
      }
    }
    for (const side of (bundle.sideChats || [])) {
      const childBundle = controller.getBundle(side.sideSessionId);
      for (const item of (childBundle.annotations || [])) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          combined.push({ ...item, _fromParent: false });
        }
      }
    }

    const openItems = combined.filter((item) => (item.status || 'open') === 'open');
    const resolvedItems = combined.filter((item) => item.status === 'resolved');
    const visibleItems = filter === 'open' ? openItems : (filter === 'resolved' ? resolvedItems : combined);

    const handleSendToMain = async (items) => {
      if (!activeSessionId || items.length === 0 || sending) return;
      setSending(true);
      try {
        const text = items.length === 1
          ? formatSingleAnnotationPrompt(items[0], { locale: localeLang })
          : formatBatchReviewPrompt(items, { locale: localeLang, onlyOpen: false });
        const ok = await controller.injectPromptIntoSession(activeSessionId, text);
        showNotice(ok ? translate('annotations.sentToMain') : translate('annotations.composerUnavailable'));
      } finally {
        setSending(false);
      }
    };

    const handleSendToSide = async (items) => {
      if (!activeSessionId || items.length === 0 || sending) return;
      setSending(true);
      try {
        const text = items.length === 1
          ? formatSingleAnnotationPrompt(items[0], { locale: localeLang })
          : formatBatchReviewPrompt(items, { locale: localeLang, onlyOpen: false });
        const { injected } = await controller.openOrForkSideChat(activeSessionId, {
          snippet: items[0].selectedText,
          annotationId: items[0].id,
          initialPrompt: text,
        });
        showNotice(injected ? translate('annotations.sentToSide') : translate('annotations.composerUnavailable'));
      } catch (err) {
        showNotice(String(err?.message || err));
      } finally {
        setSending(false);
      }
    };

    const handleCopyAll = async () => {
      const target = visibleItems.length > 0 ? visibleItems : openItems;
      if (target.length === 0) return;
      const text = formatBatchReviewPrompt(target, { locale: localeLang, onlyOpen: false });
      try {
        await navigator.clipboard.writeText(text);
        showNotice(translate('annotations.copied'));
      } catch {
        showNotice(translate('annotations.clipboardUnavailable'));
      }
    };

    const handleLocate = (item) => {
      const found = highlights.locateAndPulse(item);
      if (!found) showNotice(translate('annotations.notFound'));
    };

    const handleSaveEdit = async (item) => {
      const trimmed = editText.trim();
      if (!trimmed) {
        setEditError(translate('popover.emptyError'));
        return;
      }
      setBusyId(item.id);
      setEditError('');
      try {
        await controller.updateAnnotation({
          sessionId: activeSessionId,
          id: item.id,
          comment: trimmed,
        });
        setEditingId(null);
        setEditText('');
      } catch (err) {
        showNotice(String(err?.message || err));
      } finally {
        setBusyId(null);
      }
    };

    const handleToggle = async (item) => {
      setBusyId(item.id);
      try {
        await controller.toggleAnnotationStatus({ sessionId: activeSessionId, id: item.id });
      } catch (err) {
        showNotice(String(err?.message || err));
      } finally {
        setBusyId(null);
      }
    };

    const handleDelete = async (item) => {
      setBusyId(item.id);
      try {
        await controller.deleteAnnotation({ sessionId: activeSessionId, id: item.id });
      } catch (err) {
        showNotice(String(err?.message || err));
      } finally {
        setBusyId(null);
      }
    };

    const emptyTitle = combined.length === 0
      ? translate('annotations.emptyTitle')
      : (filter === 'open' ? translate('annotations.emptyOpen') : translate('annotations.emptyResolved'));

    return h('div', { className: 'dsh-side-notes-root', 'data-dsh-side-ui': 'annotations-panel' },
      h('div', { className: 'dsh-side-notes-toolbar' },
        h('div', { className: 'dsh-side-filter-row' },
          h('div', { className: 'dsh-side-filter-tabs', role: 'tablist' },
            [
              ['open', `${translate('annotations.filter.open')} (${openItems.length})`],
              ['resolved', `${translate('annotations.filter.resolved')} (${resolvedItems.length})`],
              ['all', `${translate('annotations.filter.all')} (${combined.length})`],
            ].map(([key, label]) => h('button', {
              key,
              type: 'button',
              role: 'tab',
              'aria-selected': String(filter === key),
              className: 'dsh-side-filter-tab',
              'data-active': String(filter === key),
              onClick: () => setFilter(key),
            }, label))),
          combined.length > 0
            ? h('button', {
              type: 'button',
              className: 'dsh-side-mini-btn',
              onClick: () => { void handleCopyAll(); },
            }, translate('annotations.copyAll'))
            : null),
        openItems.length > 0
          ? h('div', { className: 'dsh-side-batch-row' },
            h('button', {
              type: 'button',
              className: 'dsh-side-btn dsh-side-btn--primary',
              disabled: sending,
              onClick: () => { void handleSendToMain(openItems); },
            }, sending ? translate('annotations.sending') : `${translate('annotations.batchMain')} (${openItems.length})`),
            h('button', {
              type: 'button',
              className: 'dsh-side-btn',
              disabled: sending,
              onClick: () => { void handleSendToSide(openItems); },
            }, sending ? translate('annotations.sending') : `${translate('annotations.batchSide')} (${openItems.length})`))
          : null,
        controller.offline
          ? h('div', { className: 'dsh-side-toast', role: 'status' }, translate('annotations.offlineNotice'))
          : null,
        notice ? h('div', { className: 'dsh-side-toast', role: 'status' }, notice) : null),
      visibleItems.length === 0
        ? h('div', { className: 'dsh-side-empty' },
          h('div', { className: 'dsh-side-empty-title' }, emptyTitle),
          combined.length === 0
            ? h('div', { className: 'dsh-side-empty-desc' }, translate('annotations.emptyDesc'))
            : null)
        : h('div', { className: 'dsh-side-notes-list' },
          visibleItems.map((item) => {
            const isEditing = editingId === item.id;
            const isResolved = item.status === 'resolved';
            const tagKey = item.tag || 'comment';
            return h('div', {
              key: item.id,
              className: 'dsh-side-note-card',
              'data-resolved': String(isResolved),
            },
            h('div', { className: 'dsh-side-note-meta' },
              h('div', { className: 'dsh-side-note-badges' },
                h('span', { className: `dsh-side-badge dsh-side-badge--${tagKey}` },
                  translate(`popover.tag.${tagKey}`)),
                item._fromParent
                  ? h('span', { className: 'dsh-side-badge dsh-side-badge--parent' },
                    translate('annotations.fromParent'))
                  : null),
              h('span', null, formatRelativeTime(item.updatedAt || item.createdAt))),
            h('div', {
              className: 'dsh-side-quote-preview',
              title: translate('annotations.locate'),
              onClick: () => handleLocate(item),
            }, item.selectedText),
            isEditing
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                h('textarea', {
                  className: 'dsh-side-textarea',
                  value: editText,
                  onChange: (e) => {
                    setEditText(e.target.value);
                    if (editError) setEditError('');
                  },
                  onKeyDown: (e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSaveEdit(item);
                    } else if (e.key === 'Escape') {
                      setEditingId(null);
                      setEditError('');
                    }
                  },
                }),
                editError ? h('div', { className: 'dsh-side-error', role: 'alert' }, editError) : null,
                h('div', { className: 'dsh-side-note-actions' },
                  h('button', {
                    type: 'button',
                    className: 'dsh-side-btn dsh-side-btn--primary',
                    disabled: busyId === item.id || !editText.trim(),
                    onClick: () => { void handleSaveEdit(item); },
                  }, translate('annotations.save')),
                  h('button', {
                    type: 'button',
                    className: 'dsh-side-btn',
                    onClick: () => {
                      setEditingId(null);
                      setEditError('');
                    },
                  }, translate('annotations.cancel'))))
              : h('div', { className: 'dsh-side-note-comment' }, item.comment),
            !isEditing
              ? h('div', { className: 'dsh-side-note-actions' },
                h('button', {
                  type: 'button',
                  className: 'dsh-side-mini-btn',
                  onClick: () => handleLocate(item),
                }, translate('annotations.locate')),
                h('button', {
                  type: 'button',
                  className: 'dsh-side-mini-btn',
                  disabled: sending,
                  onClick: () => { void handleSendToMain([item]); },
                }, translate('annotations.sendMain')),
                h('button', {
                  type: 'button',
                  className: 'dsh-side-mini-btn',
                  disabled: sending,
                  onClick: () => { void handleSendToSide([item]); },
                }, translate('annotations.sendSide')),
                h('button', {
                  type: 'button',
                  className: 'dsh-side-mini-btn',
                  onClick: () => {
                    setEditingId(item.id);
                    setEditText(item.comment);
                    setEditError('');
                  },
                }, translate('annotations.edit')),
                h('button', {
                  type: 'button',
                  className: 'dsh-side-mini-btn',
                  disabled: busyId === item.id,
                  onClick: () => { void handleToggle(item); },
                }, isResolved ? translate('annotations.reopen') : translate('annotations.resolve')),
                h('button', {
                  type: 'button',
                  className: 'dsh-side-mini-btn dsh-side-mini-btn--danger',
                  disabled: busyId === item.id,
                  onClick: () => { void handleDelete(item); },
                }, translate('annotations.delete')))
              : null);
          })));
  };
}
