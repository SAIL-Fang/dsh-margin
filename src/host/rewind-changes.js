import path from 'node:path';

export const MAX_TRACKED_FILES = 25;
export const MAX_TRACKED_COMMANDS = 10;
export const MAX_FILE_SNIPPET_CHARS = 500;
export const MAX_COMMAND_DISPLAY_CHARS = 180;
export const MAX_WORKSPACE_NOTE_CHARS = 4500;

const FILE_EDIT_TOOLS = new Set([
  'edit',
  'multi_edit',
  'multiedit',
  'apply_patch',
  'patch',
  'replace_in_file',
  'str_replace',
]);

const FILE_WRITE_TOOLS = new Set([
  'write',
  'write_file',
  'create_file',
  'fs_write',
]);

const FILE_DELETE_TOOLS = new Set([
  'delete_file',
  'remove_file',
  'rm_file',
]);

const SHELL_TOOLS = new Set([
  'bash',
  'shell',
  'run_command',
  'execute_command',
  'terminal',
]);

const READ_ONLY_SIMPLE_CMDS = new Set([
  'ls', 'll', 'la', 'pwd', 'cat', 'head', 'tail', 'wc', 'stat', 'file',
  'which', 'whereis', 'type', 'whoami', 'id', 'uname', 'date', 'env',
  'printenv', 'rg', 'grep', 'egrep', 'fgrep', 'echo', 'printf', 'true',
  'false', 'test', '[', 'sort', 'uniq', 'cut', 'tr', 'basename', 'dirname',
  'realpath', 'readlink', 'du', 'df', 'ps', 'lsof', 'tree', 'jq', 'less',
  'more', 'nl', 'awk', 'diff', 'cmp', 'md5', 'md5sum', 'sha256sum', 'shasum',
]);

const READ_ONLY_GIT_SUBCMDS = new Set([
  'status', 'diff', 'log', 'show', 'rev-parse', 'ls-files', 'ls-tree',
  'describe', 'blame', 'shortlog', 'rev-list', 'cat-file', 'symbolic-ref',
  'merge-base', 'name-rev', 'for-each-ref', 'grep', 'check-ignore',
]);

function safeParseJsonObject(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function collectTextFromBlocks(blocks) {
  if (typeof blocks === 'string') return blocks;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

function normalizePathKey(filePath, cwd) {
  const raw = String(filePath || '').trim();
  if (!raw) return '';
  if (cwd && !path.isAbsolute(raw)) {
    return path.resolve(cwd, raw);
  }
  return path.normalize(raw);
}

function formatDisplayPath(filePath, cwd) {
  const raw = String(filePath || '').trim();
  if (!raw) return '';
  if (cwd) {
    const abs = path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(cwd, raw);
    const rel = path.relative(cwd, abs);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
  }
  return raw.split(path.sep).join('/');
}

function truncateText(text, maxChars) {
  const s = String(text || '');
  if (s.length <= maxChars) return s;
  return `${s.slice(0, Math.max(0, maxChars - 1))}…`;
}

function redactInlineSecrets(command) {
  return String(command || '')
    .replace(/\b([A-Z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|APIKEY|AUTH)[A-Z0-9_]*)=([^\s'"]+|'[^']*'|"[^"]*")/gi, '$1=[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]');
}

function stripQuotedStrings(cmd) {
  return cmd
    .replace(/'[^']*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

function isReadOnlySegment(segment) {
  const trimmed = segment.trim();
  if (!trimmed) return true;

  // Strip quoted strings before scanning for redirections or subshells.
  const unquoted = stripQuotedStrings(trimmed);

  // Any file output redirection (> or >>) outside fd-to-fd (2>&1, 2>/dev/null) is mutating.
  const withoutSafeRedir = unquoted
    .replace(/\b\d*>&\d+\b/g, '')
    .replace(/\b\d*>\s*\/dev\/null\b/g, '');
  if (/(?:^|[^<])>{1,2}/.test(withoutSafeRedir)) return false;

  // Command substitution $(...) or backticks might execute arbitrary mutating commands.
  if (/\$\(|`/.test(unquoted)) return false;

  // Skip leading env var assignments like FOO=bar cmd ...
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  let idx = 0;
  while (idx < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[idx])) {
    idx += 1;
  }
  if (idx >= tokens.length) return true;

  const cmd = path.basename(tokens[idx]);
  const rest = tokens.slice(idx + 1);

  if (cmd === 'sed') {
    // sed without -i / --in-place is read-only.
    return !rest.some((t) => t === '-i' || t.startsWith('-i') || t === '--in-place' || t.startsWith('--in-place='));
  }

  if (cmd === 'find') {
    return !rest.some((t) => t === '-delete' || t === '-exec' || t === '-execdir' || t === '-ok' || t === '-okdir' || t === '-fprint' || t === '-fls');
  }

  if (cmd === 'git') {
    // Skip global git flags such as -C <dir>, --no-pager, -c k=v.
    let g = 0;
    while (g < rest.length && rest[g].startsWith('-')) {
      const flag = rest[g];
      g += 1;
      if ((flag === '-C' || flag === '-c' || flag === '--git-dir' || flag === '--work-tree') && g < rest.length) {
        g += 1;
      }
    }
    const sub = rest[g] || '';
    if (READ_ONLY_GIT_SUBCMDS.has(sub)) return true;
    if (sub === 'branch') {
      return !rest.slice(g + 1).some((t) => /^-(d|D|m|M|c|C|f|u)$/.test(t) || /^--(delete|move|copy|force|set-upstream|unset-upstream)/.test(t));
    }
    if (sub === 'remote') {
      const sub2 = rest[g + 1] || '';
      return !sub2 || sub2 === '-v' || sub2 === '--verbose' || sub2 === 'show' || sub2 === 'get-url';
    }
    if (sub === 'config') {
      return rest.slice(g + 1).some((t) => t === '--get' || t === '--list' || t === '-l' || t === '--get-all');
    }
    return false;
  }

  if (cmd === 'xargs') return false;
  return READ_ONLY_SIMPLE_CMDS.has(cmd);
}

export function isLikelyReadOnlyShellCommand(command) {
  const raw = String(command || '').trim();
  if (!raw) return true;
  // Multi-line scripts or heredocs are conservatively treated as potentially mutating.
  if (raw.includes('<<')) return false;

  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (lines.length === 0) return true;

  for (const line of lines) {
    // Split on top-level control operators outside quotes.
    const segments = [];
    let current = '';
    let quote = '';
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quote) {
        current += ch;
        if (ch === '\\' && quote === '"' && i + 1 < line.length) {
          i += 1;
          current += line[i];
        } else if (ch === quote) {
          quote = '';
        }
        continue;
      }
      if (ch === '\'' || ch === '"') {
        quote = ch;
        current += ch;
        continue;
      }
      if (ch === ';' || ch === '|') {
        segments.push(current);
        current = '';
        if (ch === '|' && line[i + 1] === '|') i += 1;
        continue;
      }
      if (ch === '&' && line[i + 1] === '&') {
        segments.push(current);
        current = '';
        i += 1;
        continue;
      }
      current += ch;
    }
    if (current) segments.push(current);

    for (const seg of segments) {
      if (!isReadOnlySegment(seg)) return false;
    }
  }
  return true;
}

function buildEditSnippet(args, meta) {
  const diffs = Array.isArray(meta?.diffs) && meta.diffs.length > 0 ? meta.diffs : null;
  let oldText = '';
  let newText = '';
  if (diffs) {
    const first = diffs[0];
    oldText = typeof first?.oldText === 'string' ? first.oldText : '';
    newText = typeof first?.newText === 'string' ? first.newText : '';
  } else {
    oldText = typeof args?.old_string === 'string' ? args.old_string : (typeof args?.oldText === 'string' ? args.oldText : '');
    newText = typeof args?.new_string === 'string' ? args.new_string : (typeof args?.newText === 'string' ? args.newText : '');
  }
  if (!oldText && !newText) return '';
  const half = Math.floor((MAX_FILE_SNIPPET_CHARS - 40) / 2);
  const parts = [];
  if (oldText) parts.push(`replaced: ${truncateText(oldText.trim(), half)}`);
  if (newText) parts.push(`with: ${truncateText(newText.trim(), half)}`);
  return parts.join('\n');
}

function buildWriteSnippet(args) {
  const content = typeof args?.content === 'string' ? args.content : '';
  if (!content) return '';
  const lineCount = content.split(/\r?\n/).length;
  const preview = truncateText(content.trim(), MAX_FILE_SNIPPET_CHARS - 40);
  return `(${lineCount} lines) ${preview}`;
}

function extractPathFromArgs(args) {
  const candidates = [
    args?.file_path,
    args?.path,
    args?.filePath,
    args?.target_path,
    args?.targetPath,
    args?.filename,
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return '';
}

function resolveSessionCwd(events, explicitCwd) {
  if (typeof explicitCwd === 'string' && explicitCwd.trim()) return explicitCwd.trim();
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev !== 'object') continue;
    const candidate = ev.data?.cwd
      || ev.data?.workdir
      || ev.data?.workspaceDir
      || ev.data?.meta?.cwd;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }
  return '';
}

function inferToolCategory(name, meta) {
  const lower = String(name || '').toLowerCase();
  if (FILE_EDIT_TOOLS.has(lower)) return 'edit';
  if (FILE_WRITE_TOOLS.has(lower)) return 'write';
  if (FILE_DELETE_TOOLS.has(lower)) return 'delete';
  if (SHELL_TOOLS.has(lower)) return 'shell';
  if (meta && typeof meta === 'object') {
    if (meta.operation === 'create') return 'write';
    if (meta.operation === 'delete') return 'delete';
    if (typeof meta.path === 'string' && (Array.isArray(meta.diffs) || meta.operation)) return 'edit';
  }
  return 'other';
}

export function extractRewoundWorkspaceChanges(events, startSeq = 0, options = {}) {
  const list = Array.isArray(events) ? events : [];
  const from = typeof startSeq === 'number' && startSeq >= 0 ? startSeq : 0;
  const cwd = resolveSessionCwd(list, options.cwd);

  // Track every tool call from startSeq onward by callId (preserving order).
  const callsById = new Map();
  const orderedCallIds = [];
  let syntheticIdSeq = 0;

  const registerCall = (callId, name, rawArgs, seq) => {
    const id = callId ? String(callId) : `anon-${seq}-${syntheticIdSeq += 1}`;
    const existing = callsById.get(id);
    const args = safeParseJsonObject(rawArgs);
    if (existing) {
      if (!existing.name && name) existing.name = String(name);
      if (Object.keys(existing.args).length === 0 && Object.keys(args).length > 0) {
        existing.args = args;
      }
      return existing;
    }
    const entry = {
      callId: id,
      name: String(name || ''),
      args,
      seq,
      result: null,
    };
    callsById.set(id, entry);
    orderedCallIds.push(id);
    return entry;
  };

  for (let i = from; i < list.length; i += 1) {
    const ev = list[i];
    if (!ev || typeof ev !== 'object') continue;
    const seq = typeof ev.seq === 'number' ? ev.seq : i;

    if (ev.type === 'tool/call') {
      const name = ev.data?.name || ev.data?.toolName || ev.data?.call?.name;
      const callId = ev.data?.callId || ev.data?.id || ev.data?.call?.id;
      const rawArgs = ev.data?.arguments ?? ev.data?.input ?? ev.data?.call?.arguments;
      if (name || callId) {
        registerCall(callId, name, rawArgs, seq);
      }
    } else if (ev.type === 'assistant/message') {
      const blocks = ev.data?.message?.content;
      if (Array.isArray(blocks)) {
        for (const block of blocks) {
          if (!block || typeof block !== 'object') continue;
          if (block.type === 'tool-call' || block.type === 'tool_use' || block.type === 'toolCall') {
            registerCall(block.id || block.callId, block.name, block.arguments ?? block.input, seq);
          }
        }
      }
    } else if (ev.type === 'tool/result') {
      const msg = ev.data?.message || ev.data;
      const callId = ev.data?.callId || msg?.toolCallId || msg?.tool_call_id || msg?.source?.callId;
      const name = ev.data?.name || ev.data?.toolName || msg?.toolName || msg?.name || '';
      const entry = callId && callsById.has(String(callId))
        ? callsById.get(String(callId))
        : registerCall(callId, name, null, seq);
      const isError = Boolean(msg?.isError || ev.data?.isError || ev.data?.error);
      const meta = ev.data?.meta && typeof ev.data.meta === 'object' ? ev.data.meta : null;
      const resultText = collectTextFromBlocks(msg?.content);
      entry.result = { isError, meta, resultText };
    }
  }

  const filesMap = new Map();
  const commands = [];
  const seenCommands = new Set();

  for (const callId of orderedCallIds) {
    const entry = callsById.get(callId);
    if (!entry) continue;
    const meta = entry.result?.meta || null;
    const category = inferToolCategory(entry.name, meta);

    if (category === 'edit' || category === 'write' || category === 'delete') {
      // A failed edit/write/delete tool did not apply changes to disk.
      if (entry.result && entry.result.isError) continue;

      const rawPath = (typeof meta?.path === 'string' && meta.path.trim())
        ? meta.path.trim()
        : extractPathFromArgs(entry.args);
      if (!rawPath) continue;

      const key = normalizePathKey(rawPath, cwd);
      const displayPath = formatDisplayPath(rawPath, cwd);
      const status = entry.result ? 'applied' : 'interrupted';

      let action = 'modified';
      if (category === 'delete') {
        action = 'deleted';
      } else if (category === 'write') {
        const op = String(meta?.operation || '').toLowerCase();
        const resText = entry.result?.resultText || '';
        action = (op === 'create' || /\bCreated file\b/i.test(resText)) ? 'created' : 'modified';
      }

      const snippet = category === 'write'
        ? buildWriteSnippet(entry.args)
        : (category === 'edit' ? buildEditSnippet(entry.args, meta) : '');

      const existing = filesMap.get(key);
      if (existing) {
        existing.editCount += 1;
        if (action === 'deleted') {
          existing.action = 'deleted';
        } else if (existing.action !== 'created') {
          existing.action = action;
        }
        if (status === 'applied') existing.status = 'applied';
        if (snippet) existing.snippets.push(snippet);
      } else {
        filesMap.set(key, {
          path: key,
          displayPath,
          action,
          status,
          editCount: 1,
          snippets: snippet ? [snippet] : [],
        });
      }
    } else if (category === 'shell') {
      const cmd = String(entry.args?.command || entry.args?.cmd || '').trim();
      if (!cmd) continue;
      if (isLikelyReadOnlyShellCommand(cmd)) continue;

      const redacted = redactInlineSecrets(cmd);
      const compactCmd = truncateText(redacted.replace(/\s+/g, ' ').trim(), MAX_COMMAND_DISPLAY_CHARS);
      const description = typeof entry.args?.description === 'string'
        ? truncateText(entry.args.description.trim(), 120)
        : '';
      const status = !entry.result
        ? 'interrupted'
        : (entry.result.isError ? 'failed' : 'completed');

      const dedupeKey = `${compactCmd}\0${status}`;
      if (seenCommands.has(dedupeKey)) continue;
      seenCommands.add(dedupeKey);

      commands.push({
        command: compactCmd,
        description,
        status,
      });
    }
  }

  const allFiles = [...filesMap.values()];
  const totalFiles = allFiles.length;
  const totalCommands = commands.length;

  return {
    hasChanges: totalFiles > 0 || totalCommands > 0,
    cwd,
    totalFiles,
    totalCommands,
    files: allFiles.slice(0, MAX_TRACKED_FILES),
    commands: commands.slice(0, MAX_TRACKED_COMMANDS),
  };
}

export function serializeInspectSummary(summary) {
  if (!summary || !summary.hasChanges) {
    return {
      hasChanges: false,
      totalFiles: 0,
      totalCommands: 0,
      files: [],
      commands: [],
    };
  }
  return {
    hasChanges: true,
    totalFiles: summary.totalFiles,
    totalCommands: summary.totalCommands,
    files: summary.files.map((f) => ({
      path: f.path,
      displayPath: f.displayPath,
      action: f.action,
      status: f.status,
      editCount: f.editCount,
    })),
    commands: summary.commands.map((c) => ({
      command: c.command,
      description: c.description,
      status: c.status,
    })),
  };
}

export function formatRewindWorkspaceNote(summary) {
  if (!summary || !summary.hasChanges) return '';

  const lines = [
    '<workspace-changes-from-superseded-turn>',
    'Note: Before the user edited and resent the next message, a superseded attempt already made changes in the workspace. Those changes remain on disk and were NOT automatically reverted. Do not assume earlier file contents still match disk; read any affected file before editing or relying on it.',
  ];

  if (summary.files.length > 0) {
    lines.push('');
    lines.push(`Modified files still on disk (${summary.totalFiles}):`);
    for (const file of summary.files) {
      const statusTag = file.status === 'interrupted'
        ? `${file.action}, interrupted before confirmation`
        : (file.editCount > 1 ? `${file.action}, ${file.editCount} edits` : file.action);
      lines.push(`- ${file.displayPath} (${statusTag})`);
      const latestSnippet = Array.isArray(file.snippets) && file.snippets.length > 0
        ? file.snippets[file.snippets.length - 1]
        : '';
      if (latestSnippet) {
        const indented = latestSnippet
          .split('\n')
          .map((l) => `  ${l}`)
          .join('\n');
        lines.push(indented);
      }
    }
    if (summary.totalFiles > summary.files.length) {
      lines.push(`- ...and ${summary.totalFiles - summary.files.length} more file(s)`);
    }
  }

  if (summary.commands.length > 0) {
    lines.push('');
    lines.push(`Potentially mutating shell commands executed (${summary.totalCommands}):`);
    for (const cmd of summary.commands) {
      const descPart = cmd.description ? ` — ${cmd.description}` : '';
      lines.push(`- [${cmd.status}] \`${cmd.command}\`${descPart}`);
    }
    if (summary.totalCommands > summary.commands.length) {
      lines.push(`- ...and ${summary.totalCommands - summary.commands.length} more command(s)`);
    }
  }

  lines.push('</workspace-changes-from-superseded-turn>');
  const full = lines.join('\n');
  if (full.length <= MAX_WORKSPACE_NOTE_CHARS) return full;

  const closing = '\n...(truncated; inspect affected files on disk as needed)\n</workspace-changes-from-superseded-turn>';
  return `${full.slice(0, MAX_WORKSPACE_NOTE_CHARS - closing.length)}${closing}`;
}
