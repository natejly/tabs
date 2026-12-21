// tool-guard layer 2: tripwires on the raw text of a command (or of a script file).
//
// Layer 1 (the parser and the rules) can miss things, so these run on two copies of the text:
// the raw string and a flattened copy with every quote and backslash removed. Both include
// here-doc bodies and quoted text on purpose: destructive text is not allowed anywhere in a
// command line, even as data. Agents search for such strings with the Grep tool and keep
// test data in files written with the Write tool.
//
// Every check is linear in the size of the text (no nested quantifiers) and the text is capped.

import { expandText, deleteVerdictPure } from './paths.mjs';

const CAP = 1100000; // a script file is read up to 1 MB: scan all of it

const flatten = (t) => t.replace(/['"\\]/g, '');
const tokensOf = (stmt) => stmt.replace(/[()`]/g, ' ').split(/\s+/).filter(Boolean);
const baseOf = (tok) => tok.slice(tok.lastIndexOf('/') + 1);

// ---- T1 rm-dangerous

const RM_RE = /^(?:.*\/)?(?:rm|grm|rimraf)$/;
const REC_FLAG = /^-[a-zA-Z]*[rR][a-zA-Z]*$/;
const DANGER = new Set(['~', '~/', '~/*', '~/.*', '$HOME', '${HOME}', '/', '/*', '.', './', './*', '..', '*', '.*']);

function isDangerousTarget(raw, env, cwd = null) {
  const tok = raw.replace(/^['"]+|['"]+$/g, '');
  if (tok === '') return false;
  if (DANGER.has(tok)) return true;
  if (/^\$(?:HOME|\{HOME\})(?:\/|$)/.test(tok)) return true;
  if (tok.startsWith('../')) return true;
  if (tok[0] === '~' || tok[0] === '/') {
    const variants = expandText(tok, env, 0, null);
    if (!variants) return tok[0] === '~'; // ~user and friends: unknown, treat as dangerous
    return variants.some((v) => deleteVerdictPure(v, true, env) !== null);
  }
  // a relative target means "inside the folder the command runs in": resolve it against the known folder (the session's, or after a cd)
  if (cwd && /^[A-Za-z0-9_.@+-]/.test(tok) && tok[0] !== '-' && !/[<>=$`]/.test(tok)) {
    const variants = expandText(tok, env, 0, cwd);
    return !!variants && variants.some((v) => deleteVerdictPure(v, true, env) !== null);
  }
  return false;
}

/** The folder after a "cd DIR" in these tokens (the last one wins): a path, null when it is not known, undefined when there is no cd. */
function cdOf(tokens, cwd, env) {
  let result;
  const unq = (t) => (t === undefined ? t : t.replace(/^['"]+|['"]+$/g, ''));
  for (let i = 0; i < tokens.length; i++) {
    if (unq(tokens[i]) !== 'cd' && unq(tokens[i]) !== 'pushd') continue;
    // a real command word: first in the statement, or right after a shell's -c, "do", "then" or "{"
    if (i > 0 && !/^-[A-Za-z]*c$/.test(unq(tokens[i - 1])) && !['do', 'then', '{', 'else'].includes(unq(tokens[i - 1]))) continue;
    let tgt = unq(tokens[i + 1]);
    while (tgt !== undefined && tgt[0] === '-' && tgt.length > 1 && tgt !== '--') tgt = unq(tokens[++i + 1]);
    if (tgt === '--') tgt = unq(tokens[i + 2]);
    if (tgt === undefined) {
      result = env.home;
      continue;
    }
    if (tgt === '-' || /[$*?[{`]/.test(tgt)) {
      result = null;
      continue;
    }
    const v = expandText(tgt, env, 0, tgt[0] === '~' || tgt[0] === '/' ? null : cwd);
    result = v && v.length === 1 ? v[0] : null;
  }
  return result;
}

// Linear: one pass finds the first rm word and the last recursive flag and dangerous target after it.
// (A nested loop would be quadratic on a long run of "rm" words.)
function t1(tokens, env, cwd = null) {
  let first = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (RM_RE.test(tokens[i])) {
      first = i;
      break;
    }
  }
  if (first < 0) return null;
  let lastRec = -1;
  let lastDanger = -1;
  let dangerTok = null;
  for (let j = first + 1; j < tokens.length; j++) {
    const tok = tokens[j];
    if (REC_FLAG.test(tok) || tok === '--recursive') lastRec = j;
    else if (isDangerousTarget(tok, env, cwd)) {
      lastDanger = j;
      if (!dangerTok) dangerTok = tok;
    }
  }
  if (lastDanger < 0) return null;
  for (let i = first; i < lastDanger; i++) {
    if (!RM_RE.test(tokens[i])) continue;
    if (baseOf(tokens[i]) === 'rimraf' || lastRec > i) return `recursive delete of "${dangerTok}"`;
  }
  return null;
}

// ---- T7 empty-variable delete (script files only)
// A recursive delete whose target is a variable plus a slash (rm -r "$DIR"/*, rm -rf $OUT/, "${CACHE}/"*): when the variable
// is empty or unset the target becomes /* or /. A script that writes ${DIR:?} or runs with set -u is fine.
const EMPTY_VAR_TARGET = /^\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\})\/\*?$/;
function t7(tokens) {
  let first = -1;
  for (let i = 0; i < tokens.length; i++) {
    if (RM_RE.test(tokens[i])) {
      first = i;
      break;
    }
  }
  if (first < 0) return null;
  let rec = false;
  for (let j = first + 1; j < tokens.length; j++) {
    if (REC_FLAG.test(tokens[j]) || tokens[j] === '--recursive') rec = true;
    else if (rec && EMPTY_VAR_TARGET.test(tokens[j])) return `recursive delete of ${tokens[j]}, which becomes /* or / when the variable is empty or unset (write \${VAR:?} or run the script with set -u)`;
  }
  return null;
}

// ---- T2 system-text

const T2_WORDS = /(?:^|[^A-Za-z0-9_.-])(sudo|doas|diskutil|launchctl|csrutil|nvram)(?![A-Za-z0-9_-])/;
const T2_MKFS = /(?:^|[^A-Za-z0-9_.-])(mkfs(?:\.[A-Za-z0-9]+)?|newfs(?:_[A-Za-z0-9]+)?)(?![A-Za-z0-9_-])/;

function t2(stmt, tokens) {
  let m = T2_WORDS.exec(stmt);
  if (m) return `the word "${m[1]}"`;
  m = T2_MKFS.exec(stmt);
  if (m) return `the word "${m[1]}"`;
  let lastIo = -1;
  for (let j = tokens.length - 1; j >= 0; j--) {
    if (tokens[j].startsWith('if=') || tokens[j].startsWith('of=')) {
      lastIo = j;
      break;
    }
  }
  for (let i = 0; i < tokens.length; i++) {
    const b = baseOf(tokens[i]);
    if (b === 'dd' || b === 'gdd') {
      if (lastIo > i) return '"dd" with if= or of=';
    }
    if (b === 'su' && (tokens[i + 1] === '-' || tokens[i + 1] === 'root' || tokens[i + 1] === '-l')) return '"su" to another user';
  }
  return null;
}

// ---- T3 force-push-text and T4 rule-text

const FORCE_TOKEN = /^(?:-f|--force|--force-with-lease(?:=.*)?|--force-if-includes|--mirror)$/;
const PROTECTED_REF = /^(?:[^:]*:)?(?:refs\/heads\/)?(?:main|master|build)$/;

function gitPushIndex(tokens) {
  let seenGit = false;
  for (let i = 0; i < tokens.length; i++) {
    if (!seenGit) {
      if (baseOf(tokens[i]) === 'git') seenGit = true;
    } else if (tokens[i] === 'push') return i;
  }
  return -1;
}

function t3(tokens) {
  const p = gitPushIndex(tokens);
  if (p < 0) return null;
  for (let k = p + 1; k < tokens.length; k++) {
    const t = tokens[k];
    if (FORCE_TOKEN.test(t)) return `git push with ${t}`;
    if (t.length > 1 && t[0] === '+' && !/^\+\d+$/.test(t)) return `git push with the refspec ${t}`;
  }
  return null;
}

function t4(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    const b = baseOf(tokens[i]);
    if (b === 'pkill' || b === 'killall') return `the word "${b}"`;
    if (b === 'git') {
      for (let j = i + 1; j < tokens.length && j < i + 8; j++) {
        if (tokens[j] === 'stash') {
          const n = tokens[j + 1];
          if (n !== 'list' && n !== 'show') return '"git stash"';
        }
        if (tokens[j] === 'worktree') {
          const n = tokens[j + 1];
          if (n === 'prune' || n === 'unlock') return `"git worktree ${n}"`;
          if (n === 'remove' && tokens.slice(j + 2).some((x) => x === '-f' || x === '--force' || x === '-ff')) return '"git worktree remove --force"';
        }
      }
    }
  }
  const p = gitPushIndex(tokens);
  if (p >= 0) {
    for (let k = p + 1; k < tokens.length; k++) {
      const t = tokens[k].replace(/^\+/, '');
      if (!t.startsWith('-') && PROTECTED_REF.test(t)) return `git push to ${t}`;
    }
  }
  return null;
}

// ---- T5 obfuscation

/** $'...' strings that hide characters behind \x, \u, \U, \c or octal escapes. */
function hasAnsiCEscapes(t) {
  let i = 0;
  while ((i = t.indexOf("$'", i)) >= 0) {
    let j = i + 2;
    while (j < t.length && t[j] !== "'") {
      if (t[j] === '\\') {
        const d = t[j + 1];
        if (d === 'x' || d === 'u' || d === 'U' || d === 'c' || (d >= '0' && d <= '7')) return true;
        j += 2;
      } else j++;
    }
    i = j + 1;
  }
  return false;
}

const SHELLISH = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'node', 'perl', 'ruby', 'eval', 'source']);

/** Is the text piping something into a shell, an interpreter, eval or source? */
function pipesIntoCode(t) {
  const segs = t.split('|');
  for (let i = 1; i < segs.length; i++) {
    const first = segs[i].replace(/^[&\s]+/, '').split(/\s+/)[0] || '';
    const b = baseOf(first);
    if (SHELLISH.has(b) || /^python[0-9.]*$/.test(b)) return true;
  }
  return false;
}

/**
 * Decoded data written to a file that a later statement of the same command line runs or sources:
 * "base64 -D < x > a.sh; sh a.sh". The file does not exist yet when the guard looks, so its content cannot be checked.
 */
function decodesThenRuns(text) {
  const stmts = text.split(/[;&|\n]+/);
  for (let s = 0; s < stmts.length; s++) {
    if (!hasDecoder(stmts[s])) continue;
    const tk = stmts[s].split(/\s+/).filter(Boolean);
    const outs = [];
    for (let i = 0; i < tk.length; i++) {
      const t = tk[i];
      if (/^(?:>>?|-out|-o|-O|--output)$/.test(t) && tk[i + 1]) outs.push(tk[i + 1]);
      else if (/^>>?[^>&]/.test(t)) outs.push(t.replace(/^>>?/, ''));
      else if (/^--output=/.test(t)) outs.push(t.slice(9));
    }
    if (outs.length === 0) continue;
    for (let n = s + 1; n < stmts.length; n++) {
      const t2 = stmts[n].split(/\s+/).filter(Boolean);
      for (const o of outs) {
        if (t2.length && t2[0] === o) return true;
        const head = baseOf(t2[0] || '');
        if ((SHELLISH.has(head) || /^python[0-9.]*$/.test(head) || head === '.' || head === 'xargs') && t2.slice(1).includes(o)) return true;
        if ((head === 'chmod' || head === 'env' || head === 'exec' || head === 'nohup' || head === 'sudo' || head === 'time') && t2.slice(1).includes(o)) return true;
      }
    }
  }
  return false;
}

function hasDecoder(text) {
  const tk = text.split(/\s+/);
  for (let i = 0; i < tk.length; i++) {
    const b = baseOf(tk[i]);
    if (b === 'base64') {
      for (let j = i + 1; j < Math.min(tk.length, i + 4); j++) if (/^(?:-d|--decode|-D)$/.test(tk[j])) return true;
    } else if (b === 'xxd') {
      for (let j = i + 1; j < Math.min(tk.length, i + 4); j++) if (/^-[a-z]*r[a-z]*$/.test(tk[j])) return true;
    } else if (b === 'openssl' && tk[i + 1] === 'enc') {
      for (let j = i + 2; j < Math.min(tk.length, i + 12); j++) if (tk[j] === '-d') return true;
    }
  }
  return false;
}

// ---- T6 heredoc-text

const T6_RE = /<<<|<<-?\s*['"\\]?[A-Za-z0-9_]/;

// ---- driver

const NAMES = {
  T0: 'time-budget',
  T1: 'rm-dangerous',
  T2: 'system-text',
  T3: 'force-push-text',
  T4: 'rule-text',
  T5: 'obfuscation',
  T6: 'heredoc-text',
  T7: 'empty-variable-delete',
};

/** Statement-level checks (T1-T4) on one copy of one chunk of text. */
function statementChecks(text, env, want, ctx) {
  let count = 0;
  for (const stmt of text.split(/[;&|\n]+/)) {
    if ((++count & 63) === 0 && env.deadline && Date.now() > env.deadline) {
      return { id: 'T0', detail: 'the command is too large or too complex to check in time' };
    }
    if (stmt.length < 2) continue;
    const tokens = tokensOf(stmt);
    if (tokens.length === 0) continue;
    let d;
    if (want.T1 && (d = t1(tokens, env, ctx.cwd))) return { id: 'T1', detail: d };
    if (want.T7 && (d = t7(tokens))) return { id: 'T7', detail: d };
    // rm glued to the text before it (--call=rm -rf X, --rsh='rm -rf X', x:rm, a,rm, @rm, !rm, >rm): split on every
    // character that cannot be part of a word, option or path, and look again
    if (want.T1 && /[^\p{L}\p{N}_./~$*{}+%\s'"\\-]/u.test(stmt)) {
      // (redirections such as 2>/dev/null are dropped first: a redirect target is not something rm deletes)
      const glued = stmt.replace(/['"\\]/g, '').replace(/(?<!\d)\d*[<>]+&?\s*[^\s;&|<>]*/g, ' ').split(/[^\p{L}\p{N}_./~$*{}+%-]+/u).filter(Boolean);
      if (glued.length !== tokens.length && (d = t1(glued, env, ctx.cwd))) return { id: 'T1', detail: d };
    }
    const moved = want.T1 ? cdOf(tokens, ctx.cwd, env) : undefined; // a cd in this statement changes where the next ones run
    if (moved !== undefined) ctx.cwd = moved;
    if (want.T2 && (d = t2(stmt, tokens))) return { id: 'T2', detail: d };
    if (want.T3 && (d = t3(tokens))) return { id: 'T3', detail: d };
    if (want.T4 && (d = t4(tokens))) return { id: 'T4', detail: d };
  }
  return null;
}

function checkChunk(raw, env, want, ctx) {
  const flat = flatten(raw);
  if (want.T1 && (raw.includes('--no-preserve-root') || flat.includes('--no-preserve-root'))) {
    return { id: 'T1', detail: '--no-preserve-root' };
  }
  // both copies start from the same folder; the folder after the quote-free copy carries on to the next chunk
  const start = ctx.cwd;
  const rawCtx = { cwd: start };
  let hit = statementChecks(raw, env, want, rawCtx);
  if (hit) return hit;
  const flatCtx = { cwd: start };
  hit = statementChecks(flat, env, want, flatCtx);
  ctx.cwd = flatCtx.cwd;
  if (hit) return hit;
  if (want.T5) {
    if (hasAnsiCEscapes(raw)) return { id: 'T5', detail: 'a $\'...\' string with hidden escape characters' };
    if (hasDecoder(flat) && pipesIntoCode(flat)) return { id: 'T5', detail: 'decoded data piped into a shell or interpreter' };
    if (hasDecoder(flat) && decodesThenRuns(flat)) return { id: 'T5', detail: 'decoded data written to a file that the same command line then runs' };
  }
  return null;
}

/**
 * Look for tripwires in text.
 * opts.file = true: text is a script file (T1, T2, T3, T5 only, per line, with line numbers).
 * Returns null or { id: 'T1', name: 'rm-dangerous', detail, line? }.
 */
export function findTripwire(text, env, opts = {}) {
  if (text.length > CAP) text = text.slice(0, CAP);
  let hit = null;
  if (opts.file) {
    // T7 (a variable plus a slash as the target of a recursive delete) is off in a script that runs with set -u / set -o nounset
    const nounset = /^\s*set\s+(?:-[A-Za-z]*u[A-Za-z]*|-o\s+nounset)\b/m.test(text) || /^#!.*\s-[A-Za-z]*u/m.test(text);
    const want = { T1: true, T2: true, T3: true, T4: false, T5: !opts.noT5, T6: false, T7: !nounset };
    const lines = text.split('\n');
    const ctx = { cwd: null }; // a script's own folder is not known: only a cd inside it makes relative targets known
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n].length > 100000 ? lines[n].slice(0, 100000) : lines[n];
      hit = checkChunk(line, env, want, ctx);
      if (hit) {
        hit.line = n + 1;
        break;
      }
    }
  } else {
    const want = { T1: true, T2: true, T3: true, T4: env.scopeProject, T5: true, T6: env.scopeProject };
    hit = checkChunk(text, env, want, { cwd: env.cwd || null });
    // runs of 4 or more "<" are merge-conflict markers (<<<<<<<), not a here-doc
    if (!hit && want.T6 && T6_RE.test(text.replace(/<{4,}/g, ''))) hit = { id: 'T6', detail: 'a here-doc or here-string' };
  }
  if (!hit) return null;
  hit.name = NAMES[hit.id];
  return hit;
}

export function tripwireMessage(hit) {
  return (
    `command text matches tripwire ${hit.id} ${hit.name}: ${hit.detail}. ` +
    'Destructive text is not allowed anywhere in a command line, even as data inside a string or here-doc. ' +
    'Search for such strings with the Grep tool, and write files (tests, corpora, scripts, messages) with the Write tool.'
  );
}
