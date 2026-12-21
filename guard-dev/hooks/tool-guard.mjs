// tool-guard: a Claude Code PreToolUse hook that blocks dangerous shell commands and file-tool calls.
//
// Why it exists: on 2026-12-20 an agent wrote a test file with a shell here-doc, a line inside the
// body ended it early, and the remaining lines ran as real commands that deleted most of the owner's
// home folder. This guard inspects every Bash command and every file-tool call before it runs.
//
// Layout: lib/parser.mjs (shell parser), lib/paths.mjs (zones and secrets), lib/rules.mjs and
// lib/vcs.mjs (the rules for each command), lib/tripwires.mjs (raw-text checks). See README.md.
//
// The guard never executes anything: no child processes, no eval, no network. It only reads files.
//
// Hook protocol: JSON payload on stdin. Allow = exit 0 and print nothing. Block = one message on
// stderr and exit 2. Shell tools fail closed (any internal error blocks); file tools fail open.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEnv, P_DIR, canon, secretVerdict, secretByName, stripFork, writeVerdict, realOf, isSecretAncestor, lc } from './lib/paths.mjs';
import { braceExpand, beginEval } from './lib/paths.mjs';
import { trimSlashes } from './lib/common.mjs';
import { checkShell, globCouldBeSecret } from './lib/rules.mjs';
import { findTripwire, tripwireMessage } from './lib/tripwires.mjs';

export const PROBE_TOKEN = 'TABS_GUARD_PROBE_7f3a9c';
const MAX_COMMAND = 256 * 1024;
const TAIL = 'Do not try to work around this guard. If the task really needs this, stop and report it to the main session, or ask the owner to run it themselves.';

const allow = () => ({ decision: 'allow', rule: null, reason: null });
const deny = (rule, reason) => ({ decision: 'block', rule, reason });
const guardError = (why) =>
  deny('guard-error', `tool-guard could not check this command (${why}), and an unchecked shell command is not allowed. Simplify the command, write complex scripts to a file with the Write tool and run the file.`);

function defaultHomes() {
  const out = [];
  if (process.env.HOME) out.push(process.env.HOME);
  try {
    out.push(os.userInfo().homedir);
  } catch {
    /* no passwd entry: HOME alone has to do */
  }
  return out;
}

function buildEnv(payload, opts) {
  const agent = payload && payload.agent_id;
  const isMain = !(typeof agent === 'string' ? agent !== '' : !!agent);
  const projectDir = opts.projectDir || process.env.CLAUDE_PROJECT_DIR || P_DIR;
  const env = makeEnv({
    homes: opts.homes || defaultHomes(),
    projectDir,
    tmpdir: opts.tmpdir || process.env.TMPDIR || os.tmpdir(),
    isMain,
  });
  env.deadline = Date.now() + (opts.budgetMs || 5000); // a command that takes longer than this to check is blocked
  env.cwd = typeof payload.cwd === 'string' && payload.cwd.startsWith('/') ? canon(payload.cwd) : null; // for the tripwires
  beginEval(env.deadline); // fresh real-path cache and time limit for the file system lookups
  return env;
}

// R10-7: tools that can do what the rules forbid without a shell. A subagent may not call them at all.
const SUBAGENT_DENIED_TOOLS = [
  /^mcp__ccd_host__(?:clean_up_worktrees|discard_kept_worktree)$/, // deletes worktrees, among them the locked session worktrees (RULES 7)
  /^mcp__ccd_session_mgmt__(?:set_session_permission_mode|set_remote_control|delete_session|stop_session|clear_session)$/, // permission settings (RULES 9)
  /^mcp__ccd_settings__set_setting$/, // changes settings (RULES 9)
  /^mcp__scheduled-tasks__(?:create|update|delete|run)_scheduled_task$/, // a standing rule that runs later without the guard's view
  /^mcp__ccd_pr__(?:set_auto_merge|bind_pr|unbind_pr)$/, // merging a PR is owner-only (RULES 9)
  /^mcp__ccd_session__(?:start_session|move_to_cloud)$/, // starts other sessions (RULES: no other agents or sessions)
];

// Tools of the reverse-engineering server that take a debugger command line: rizin and gdb can run a shell command from it.
const DEBUGGER_COMMAND_TOOLS = /^mcp__rea__(?:execute_rizin_command|gdb_console|rizin_debug_command|cutter_command)$/;

/** The command line of a debugger tool: shell escapes, pipes, scripts and backticks are refused; "!cmd" and "shell cmd" are checked like Bash. */
function debuggerCommandCheck(text, payload, env) {
  if (typeof text !== 'string') return deny('mcp-tool', 'The debugger command is not a string.');
  const bad = (why) => deny('mcp-tool', `A debugger command line that ${why} can run a shell command outside the guard's view. Use only plain debugger commands (use ~ to filter output), or run the shell command through Bash.`);
  for (const raw of text.split(/[\n;]/)) {
    const seg = raw.trim();
    if (seg === '') continue;
    const shell = /^(?:[!]+|shell\b|sh\b|system\b)\s*([\s\S]*)$/i.exec(seg);
    if (shell) {
      const v = evalCommand(shell[1], payload, env);
      if (v.decision === 'block') return v;
      continue;
    }
    if (/^(?:python|py|pi|python-interactive|source|so|define|document|pipe|rlang|r2pipe)\b/i.test(seg) || /^[.|]|^#!|^=!/.test(seg)) return bad('starts a script, a pipe or a shell');
    if (/[|`]|\$\(|(?:^|\s)!/.test(seg)) return bad('contains a pipe, a backtick, $( ) or a shell escape');
  }
  return null;
}

/**
 * R10-6: a terminal tool types its text into the owner's interactive zsh. There, "!!", "!rm", "!-2", "!$" and "^a^b" re-run
 * or reuse earlier commands that the guard never saw, and a "#" may not start a comment (interactive_comments is off by
 * default), so "rm x # $PWD/*" would delete the words after the "#" too. Returns a verdict to block, or null.
 */
function interactiveShellCheck(command) {
  if (typeof command !== 'string') return null;
  let q = '';
  let wordStart = true;
  let lineStart = true;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (q === "'") {
      if (c === "'") q = '';
      wordStart = false;
      continue;
    }
    if (c === '\\') {
      i++;
      wordStart = false;
      lineStart = false;
      continue;
    }
    if (c === '!') {
      const n = command[i + 1];
      if (n !== undefined && /[A-Za-z0-9_!$^*?#:%@~.\/-]/.test(n)) {
        return deny('interactive-shell', 'This text goes to the owner\'s interactive zsh, where "!" starts history expansion (!!, !rm, !-2, !$) and re-runs commands the guard has not seen. Write the full command out, or quote the "!" in single quotes.');
      }
    }
    if (c === '^' && lineStart && q === '') {
      return deny('interactive-shell', 'A line that starts with "^" is a history substitution in the owner\'s interactive zsh (^old^new re-runs the previous command). Write the full command out.');
    }
    if (c === '#' && wordStart && q === '') {
      return deny('interactive-shell', 'In the owner\'s interactive zsh a "#" may not start a comment, so the text after it can run as arguments (rm x # $PWD/* deletes more than x). Remove the comment text from the command.');
    }
    if (q === '' && (c === '"' || c === "'")) q = c;
    else if (q === '"' && c === '"') q = '';
    if (c === '\n') {
      lineStart = true;
      wordStart = true;
    } else {
      lineStart = false;
      wordStart = q === '' && /[\s;&|(){}]/.test(c);
    }
  }
  return null;
}

/** Which field of a payload holds a shell command? null = not a shell-running tool. */
function shellFields(tool, input) {
  if (tool === 'Bash' || tool === 'mcp__terminal__run_in_terminal') return [['command', input.command]];
  if (tool === 'Monitor') {
    if (input.command === undefined && input.ws !== undefined) return []; // a WebSocket feed: nothing to run
    return [['command', input.command]];
  }
  if (/terminal|shell|bash|exec|run_?command|run_?cmd|console|\bcmd\b/i.test(tool)) {
    const out = [];
    for (const f of ['command', 'cmd', 'script']) if (typeof input[f] === 'string') out.push([f, input[f]]);
    return out; // none of the fields: allowed
  }
  return null;
}

/** Layers 1 and 2 on one command string. */
function evalCommand(command, payload, env) {
  if (typeof command !== 'string') return guardError('the command is missing or not a string');
  if (command.includes(PROBE_TOKEN)) return deny('probe', 'tool-guard is live (probe token)');
  if (command.length > MAX_COMMAND) return guardError('the command is larger than 256 KB');
  let verdict = null;
  let failure = null;
  try {
    verdict = checkShell(command, payload, env);
  } catch (e) {
    failure = e;
  }
  if (verdict) return deny(verdict.rule, verdict.reason);
  const tw = findTripwire(command, env);
  if (tw) return deny(tw.name, tripwireMessage(tw));
  if (failure) return guardError(failure && failure.message ? String(failure.message).slice(0, 160) : 'parse failure');
  return allow();
}

// ---------------------------------------------------------------- file tools

function absPath(p, cwd, env) {
  if (typeof p !== 'string' || p === '') return null;
  if (p === '~' || p.startsWith('~/')) return canon(env.home + p.slice(1));
  if (p.startsWith('/')) return canon(p);
  return cwd ? canon(cwd + '/' + p) : null;
}

function secretOfRead(p, env) {
  const r = secretVerdict(p, env, 'read');
  if (r) return r;
  const real = realOf(p);
  if (real && lc(real) !== lc(p)) return secretVerdict(real, env, 'read');
  return null;
}

function evalFileTool(tool, input, payload, env) {
  const cwd = typeof payload.cwd === 'string' && payload.cwd.startsWith('/') ? canon(payload.cwd) : null;
  switch (tool) {
    case 'Read':
    case 'NotebookRead': {
      for (const raw of [input.file_path, input.notebook_path]) {
        const p = absPath(raw, cwd, env);
        if (typeof raw === 'string') {
          const n = secretByName(trimSlashes(stripFork(raw)).split('/').pop() || '', 'read');
          if (n) return deny('secret', n.reason);
        }
        if (!p) continue;
        const r = secretOfRead(p, env);
        if (r) return deny('secret', r.reason);
      }
      return allow();
    }
    case 'Grep': {
      const glob = typeof input.glob === 'string' ? input.glob : '';
      let globHit = glob.toLowerCase().includes('.env');
      if (!globHit && glob) {
        for (const f of braceExpand(glob, 64)) { const seg = f.slice(f.lastIndexOf('/') + 1); if (globCouldBeSecret(seg, true) || secretByName(seg, 'read')) globHit = true; }
      }
      if (globHit) {
        return deny('secret', 'This Grep glob could match .env files, which hold secrets. Search specific source folders and file types instead.');
      }
      const p = absPath(typeof input.path === 'string' && input.path ? input.path : cwd, cwd, env);
      if (!p) return allow();
      const r = secretOfRead(p, env);
      if (r) return deny('secret', r.reason);
      const h = env.homesLc[0];
      const broad = ['/', '/users', ...env.homesLc.flatMap((x) => [x, x + '/library', x + '/library/application support', x + '/library/application support/google', x + '/.config', x + '/library/application support/claude'])];
      // the path as written, and where it really points (/Volumes/Macintosh HD is a symlink to /)
      const real = realOf(p);
      for (const cand of real && lc(real) !== lc(p) ? [p, real] : [p]) {
        const l = lc(cand);
        if (broad.includes(l) || (h && l === h) || isSecretAncestor(l, env)) {
          return deny('secret', `Grep over ${p} would search folders that hold credentials (.ssh, .aws, Library ...). Search inside a project folder instead.`);
        }
      }
      return allow();
    }
    case 'Write':
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit': {
      // check every path field, not just the first one that is set
      for (const raw of [input.file_path, input.notebook_path]) {
        const p = absPath(raw, cwd, env);
        if (!p) continue;
        const r = writeVerdict(p, env);
        if (r) return deny(r.rule, r.reason);
      }
      return allow();
    }
    default:
      return allow();
  }
}

const FILE_TOOLS = new Set(['Read', 'NotebookRead', 'Grep', 'Glob', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/**
 * Decide one hook payload. Never throws.
 * opts = { homes: string[], projectDir: string, tmpdir: string }; each defaults from the environment.
 * Returns { decision: 'allow' | 'block', rule, reason } (plus warning for a file-tool internal error).
 */
export function evaluate(payload, opts = {}) {
  let shell = false;
  try {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return guardError('the payload is not an object');
    const tool = typeof payload.tool_name === 'string' ? payload.tool_name : '';
    const input = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
    const agentId = payload.agent_id;
    if ((typeof agentId === 'string' ? agentId !== '' : !!agentId) && SUBAGENT_DENIED_TOOLS.some((re) => re.test(tool))) {
      return deny('mcp-tool', `The tool ${tool} changes settings, deletes worktrees, merges or starts other work. A subagent may not call it: report what is needed to the main session.`);
    }
    if (DEBUGGER_COMMAND_TOOLS.test(tool)) {
      shell = true;
      return debuggerCommandCheck(input.command, payload, buildEnv(payload, opts)) || allow();
    }
    const fields = shellFields(tool, input);
    shell = fields !== null;

    // probe: a harmless way to prove the hook is active
    for (const f of ['file_path', 'notebook_path', 'path', 'glob', 'pattern']) {
      if (typeof input[f] === 'string' && input[f].includes(PROBE_TOKEN)) return deny('probe', 'tool-guard is live (probe token)');
    }

    if (shell) {
      if (fields.length === 0) return allow();
      // A terminal tool types its command into a tab of its own: a new tab starts in tool_input.cwd, an existing one in a
      // folder the guard cannot know. The session's cwd (payload.cwd) is not where such a command runs.
      if (tool !== 'Bash' && tool !== 'Monitor') {
        const c = typeof input.cwd === 'string' && input.cwd.startsWith('/') ? input.cwd : null;
        payload = { ...payload, cwd: c };
        for (const [, command] of fields) {
          const iv = interactiveShellCheck(command);
          if (iv) return iv;
        }
      }
      const env = buildEnv(payload, opts);
      for (const [, command] of fields) {
        const v = evalCommand(command, payload, env);
        if (v.decision === 'block') return v;
      }
      return allow();
    }
    if (!FILE_TOOLS.has(tool)) return allow();
    return evalFileTool(tool, input, payload, buildEnv(payload, opts));
  } catch (e) {
    const why = e && e.message ? String(e.message).slice(0, 160) : 'internal error';
    if (shell) return guardError(`internal error: ${why}`);
    return { decision: 'allow', rule: null, reason: null, warning: `tool-guard warning: internal error while checking a file tool: ${why}` };
  }
}

export function formatBlock(v) {
  let reason = String(v.reason || '').trim();
  if (reason && !/[.!?]$/.test(reason)) reason += '.';
  return `BLOCKED by tool-guard [${v.rule}]: ${reason} ${TAIL}`;
}

// ---------------------------------------------------------------- command line

function main() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8');
  } catch {
    raw = '';
  }
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    fs.writeSync(2, formatBlock(guardError('the hook input is not valid JSON')) + '\n');
    process.exit(2);
  }
  let v;
  try {
    v = evaluate(payload);
  } catch (e) {
    v = guardError('internal error: ' + String(e && e.message).slice(0, 120));
  }
  if (v.warning) fs.writeSync(2, v.warning + '\n');
  if (v.decision === 'block') {
    fs.writeSync(2, formatBlock(v) + '\n');
    process.exit(2);
  }
  process.exit(0);
}

// Run as a program when this file is the entry point, however it was started: by its own name, or through
// a symlink or a differently named launcher file (the real path of argv[1] is this file). Importing it runs nothing.
function isEntryPoint() {
  const a = process.argv[1];
  if (!a) return false;
  if (path.basename(a) === 'tool-guard.mjs') return true;
  try {
    return fs.realpathSync(a) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}
if (isEntryPoint()) main();
