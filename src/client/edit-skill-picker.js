// DSH invokes a skill from the literal whitespace-bounded /name in user text.
// Keep completion local to the edit draft; the session's inputTriggers.pick()
// would insert into the *main* composer instead.
function editSkillHit(text, caret, end) {
  if (caret !== end || caret == null) return null;
  // An opening bracket or Chinese punctuation is also a convenient place to
  // start a token. On pick we supply the whitespace the Host needs there.
  const match = /(?:^|[\s([{（【「“，。、：；！？])\/([a-z0-9-]*)$/i.exec(text.slice(0, caret));
  if (!match || /^\S*\//.test(text.slice(caret))) return null;
  return { start: caret - match[1].length - 1, caret, query: match[1] };
}

function sameEditSkillHit(a, b) {
  return a && b && a.start === b.start && a.caret === b.caret && a.query === b.query;
}

function rankedEditSkills(catalog, query) {
  const needle = query.toLowerCase();
  const prefixes = [], others = [];
  for (const skill of catalog) {
    const name = skill.name.toLowerCase();
    if (name.startsWith(needle)) prefixes.push(skill);
    else {
      let i = 0;
      for (const ch of name) if (ch === needle[i]) i++;
      if (i === needle.length) others.push(skill);
    }
  }
  return prefixes.concat(others);
}

const CLOSED_EDIT_SKILLS = { status: 'closed', items: [], index: 0 };

// Decide which gestures belong to this editor. In particular, don't let a
// quick Enter erase the active token with a newline while its list is loading.
export function editSkillKeyAction(event, menu, composing) {
  if (composing || event.isComposing || event.nativeEvent?.isComposing || event.nativeEvent?.keyCode === 229) return;
  const { key, ctrlKey, metaKey, shiftKey, altKey } = event;
  if (key === 'Enter' && (ctrlKey || metaKey) && !shiftKey && !altKey && !(ctrlKey && metaKey)) return 'save';
  if (ctrlKey || metaKey || shiftKey || altKey) return;
  if (key === 'Escape') return menu.status !== 'closed' ? 'dismiss' : event.repeat ? 'wait' : 'cancel';
  if (key === 'Enter' && menu.status === 'loading') return 'wait';
  if (menu.status !== 'ready' || !menu.items.length) return;
  if (key === 'ArrowUp') return 'previous';
  if (key === 'ArrowDown') return 'next';
  if (key === 'Enter' || key === 'Tab') return 'pick';
}

// One instance per open editor: one lazy directory lookup, local filtering on
// keystrokes, and no history-row or cross-session cache to invalidate.
export function createEditSkillPicker(ctx, sessionId, publish) {
  const lifetime = new AbortController();
  let state = CLOSED_EDIT_SKILLS;
  let hit = null, catalog = null, pending = null;

  function show(next) {
    if (lifetime.signal.aborted || state === next) return;
    state = next;
    publish(next);
  }
  function showMatches() {
    show({ status: 'ready', items: rankedEditSkills(catalog, hit.query), index: 0 });
  }
  async function list() {
    if (ctx.sessions?.subagentAddress?.(sessionId) != null) return [];
    const skills = typeof ctx.get === 'function'
      ? (ctx.get('remote:skills') ?? ctx.get('remote.skills'))
      : ctx.remote?.skills;
    if (typeof skills?.list !== 'function') throw new Error('Skill catalog unavailable');
    const result = await skills.list({ sessionId }, lifetime.signal);
    if (!result?.ok || !Array.isArray(result.value?.skills)) throw new Error('Skill catalog unavailable');
    return result.value.skills.filter(skill => typeof skill?.name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(skill.name));
  }
  function dismiss() {
    // Keep the hit: re-tracking the same caret must not undo Escape or blur.
    show(CLOSED_EDIT_SKILLS);
  }
  function highlight(index) {
    if (state.status === 'ready' && state.items[index] && index !== state.index) show({ ...state, index });
  }
  return {
    track(text, caret, end) {
      if (lifetime.signal.aborted) return;
      const next = editSkillHit(text, caret, end);
      if (sameEditSkillHit(next, hit)) return pending;
      hit = next;
      if (!hit) return show(CLOSED_EDIT_SKILLS);
      if (catalog) return showMatches();
      if (state.status !== 'loading') show({ status: 'loading', items: [], index: 0 });
      pending ??= list().then(items => {
        catalog = items;
        // Use the latest caret/query, not the one that started the RPC.
        if (state.status !== 'closed') showMatches();
      }, () => {
        if (state.status !== 'closed') show({ status: 'error', items: [], index: 0 });
      }).finally(() => { pending = null; });
      return pending;
    },
    highlight,
    move(delta) {
      const n = state.items.length;
      if (n) highlight((state.index + delta + n) % n);
    },
    pick(index, text, caret, end) {
      if (lifetime.signal.aborted || state.status !== 'ready' || !state.items[index]
          || !sameEditSkillHit(hit, editSkillHit(text, caret, end))) return null;
      const before = text.slice(0, hit.start);
      const after = text.slice(caret);
      const leadingSpace = before && !/\s$/.test(before) ? ' ' : '';
      const token = `${leadingSpace}/${state.items[index].name}`;
      // Leave one space to type into, even immediately before a newline.
      const suffix = after.startsWith(' ') ? after : ` ${after}`;
      dismiss();
      return { text: before + token + suffix, caret: before.length + token.length + 1 };
    },
    dismiss,
    dispose() { lifetime.abort(); },
  };
}
