export function summarizeSessionEventsForFork(entries) {
  const list = Array.isArray(entries) ? entries : [];
  let durableCount = 0;
  let lastDurableSeq = -1;
  let lastCompletedBoundary = -1;
  let completedTurnCount = 0;
  let startedTurnCount = 0;
  let openTurnDepth = 0;
  let userMessageCount = 0;
  let assistantMessageCount = 0;

  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const isEnvelope = raw.type === 'event' && raw.event && typeof raw.event === 'object';
    if (raw.type === 'transient') continue;
    const ev = isEnvelope ? raw.event : raw;
    if (!ev || typeof ev.type !== 'string') continue;

    durableCount += 1;
    const seq = typeof ev.seq === 'number' && Number.isSafeInteger(ev.seq) && ev.seq >= 0 ? ev.seq : durableCount - 1;
    if (seq > lastDurableSeq) lastDurableSeq = seq;

    if (ev.type === 'turn/start') {
      startedTurnCount += 1;
      openTurnDepth += 1;
    } else if (ev.type === 'turn/end') {
      if (openTurnDepth > 0) openTurnDepth -= 1;
      completedTurnCount += 1;
      lastCompletedBoundary = seq;
    } else if (ev.type === 'user/message') {
      userMessageCount += 1;
    } else if (ev.type === 'assistant/message') {
      assistantMessageCount += 1;
    }
  }

  return {
    durableCount,
    lastDurableSeq,
    lastCompletedBoundary,
    startedTurnCount,
    completedTurnCount,
    hasOpenTurn: openTurnDepth > 0,
    userMessageCount,
    assistantMessageCount,
  };
}

export function chooseForkStrategy(entries) {
  const summary = summarizeSessionEventsForFork(entries);
  if (summary.completedTurnCount > 0) {
    return {
      mode: 'completed-turn',
      atSeq: undefined,
      inheritedEventCount: summary.lastCompletedBoundary >= 0 ? summary.lastCompletedBoundary + 1 : summary.durableCount,
      inheritedTurnCount: summary.completedTurnCount,
      summary,
    };
  }
  if (summary.lastDurableSeq >= 0) {
    return {
      mode: 'open-turn',
      atSeq: summary.lastDurableSeq,
      inheritedEventCount: summary.lastDurableSeq + 1,
      inheritedTurnCount: Math.max(summary.startedTurnCount, 1),
      summary,
    };
  }
  return {
    mode: 'fresh-blank',
    atSeq: undefined,
    inheritedEventCount: 0,
    inheritedTurnCount: 0,
    summary,
  };
}

export function buildForkTitle(parentTitle, existingCount = 0, locale = 'zh') {
  const lang = String(locale).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  const index = Math.max(1, Number(existingCount || 0) + 1);
  if (index === 1) {
    return lang === 'zh' ? '侧边聊天' : 'Side chat';
  }
  return lang === 'zh' ? `侧边聊天 #${index}` : `Side chat #${index}`;
}

export function analyzeSideChatHistory(entries, forkInfo = null) {
  const list = Array.isArray(entries) ? entries : [];
  let seedSeq = null;
  const turnSeqs = [];
  let currentTurn = 0;

  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || raw.type === 'transient') continue;
    const ev = raw.type === 'event' && raw.event && typeof raw.event === 'object' ? raw.event : raw;
    if (!ev || typeof ev.type !== 'string') continue;
    const seq = typeof ev.seq === 'number' && Number.isSafeInteger(ev.seq) ? ev.seq : null;

    if (ev.type === 'session/end-seed' && seq !== null) {
      seedSeq = seq;
      continue;
    }

    if (ev.type === 'turn/start') {
      const explicitTurn = typeof ev.data?.turn === 'number' && Number.isSafeInteger(ev.data.turn)
        ? ev.data.turn
        : currentTurn + 1;
      currentTurn = explicitTurn;
      if (seq !== null) turnSeqs.push({ turn: currentTurn, seq });
    }
  }

  const cutoffSeq = seedSeq !== null
    ? seedSeq
    : (typeof forkInfo?.forkAtSeq === 'number' && Number.isSafeInteger(forkInfo.forkAtSeq)
      ? forkInfo.forkAtSeq + 1
      : null);

  if (cutoffSeq === null) {
    return {
      seedSeq: null,
      inheritedTurns: [],
      newTurns: turnSeqs.map((t) => t.turn),
      hasNewTurns: turnSeqs.length > 0,
    };
  }

  const inheritedTurns = [];
  const newTurns = [];
  for (const item of turnSeqs) {
    if (item.seq < cutoffSeq) inheritedTurns.push(item.turn);
    else newTurns.push(item.turn);
  }

  return {
    seedSeq: cutoffSeq,
    inheritedTurns,
    newTurns,
    hasNewTurns: newTurns.length > 0,
  };
}

export function buildForkContextSummary(record, locale = 'zh') {
  const lang = String(locale).toLowerCase().startsWith('zh') ? 'zh' : 'en';
  if (!record) return lang === 'zh' ? '侧边分支对话' : 'Side chat';
  if (record.forkMode === 'fresh-blank') {
    return lang === 'zh'
      ? '主对话尚无历史轮次，已共享当前工作区上下文'
      : 'Created from blank parent; sharing workspace context';
  }
  const turns = Number(record.inheritedTurnCount || 0);
  const events = Number(record.inheritedEventCount || 0);
  const seqLabel = typeof record.forkAtSeq === 'number' ? `seq #${record.forkAtSeq}` : '';
  if (lang === 'zh') {
    const parts = [];
    if (turns > 0) parts.push(`已保留 ${turns} 轮对话上下文`);
    else if (events > 0) parts.push(`已保留 ${events} 条历史事件`);
    else parts.push('已保留父会话完整 Fork 上下文');
    if (seqLabel) parts.push(seqLabel);
    return parts.join(' · ');
  }
  const parts = [];
  if (turns > 0) parts.push(`Preserved ${turns} turn${turns === 1 ? '' : 's'} of context`);
  else if (events > 0) parts.push(`Preserved ${events} events`);
  else parts.push('Preserved parent fork context');
  if (seqLabel) parts.push(seqLabel);
  return parts.join(' · ');
}
