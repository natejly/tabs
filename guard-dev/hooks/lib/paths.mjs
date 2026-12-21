// tool-guard path model: normalization, temp zones, deletion zones, write zones, secret paths.
//
// Everything here is pure except realOf(), which only reads the file system (realpath).
// A "verdict" is null (fine) or { rule, reason } (blocked).

import fs from 'node:fs';
import path from 'node:path';
import { litWord } from './parser.mjs';
import { squeezeRuns } from './common.mjs';

export const P_DIR = '/Users/natejly/Desktop/personal-agent';

/**
 * NFC + case fold. APFS folds case with Unicode rules, so U+017F (long s) is the same letter as s: fold through
 * upper case first (toLowerCase alone leaves it alone). Over-folding is safe here: it can only block more.
 */
export const lc = (s) => s.normalize('NFC').toUpperCase().toLowerCase();

/** The macOS firmlink /System/Volumes/Data/<x> is the same file as /<x>: map it back. */
function unFirmlink(p) {
  const m = /^\/System\/Volumes\/Data(?=\/|$)/i.exec(p);
  return m ? p.slice(m[0].length) || '/' : p;
}

/** Map the data firmlink, and /tmp, /var and /etc, to their real places. */
export function mapSys(p) {
  p = unFirmlink(p);
  return /^\/(?:tmp|var|etc)(?=\/|$)/i.test(p) ? '/private' + p : p;
}

/** Collapse ".", ".." and repeated slashes, map the /tmp family and the data firmlink. Input must be absolute. */
export function canon(p) {
  return mapSys(path.posix.resolve(p.normalize('NFC')));
}

const under = (l, base) => l === base || l.startsWith(base + '/');
const segsOf = (l) => l.split('/').filter(Boolean);

/** Tracked state while walking a command: the working directory and the variables set so far. */
export class State {
  constructor(cwd, vars) {
    this.cwd = cwd; // canonical absolute path, or null when unknown
    this.vars = vars || new Map(); // name -> { v: string | null, fresh?: boolean }
  }
  clone() {
    return new State(this.cwd, new Map(this.vars));
  }
}

/**
 * The environment of one evaluation.
 * homes: HOME values; projectDir: the session's project folder; tmpdir: $TMPDIR; isMain: no agent_id.
 */
export function makeEnv({ homes, projectDir, tmpdir, isMain, P = P_DIR }) {
  const homeList = [];
  for (const h of homes || []) {
    if (typeof h === 'string' && h.startsWith('/') && h.length > 1) {
      const c = canon(h);
      if (!homeList.includes(c)) homeList.push(c);
    }
  }
  const homesLc = homeList.map(lc);
  const home = homeList[0] || '/nonexistent-home';
  const projRaw = typeof projectDir === 'string' && projectDir.startsWith('/') ? canon(projectDir) : canon(P);
  let projLc = lc(projRaw);
  // A project folder that is HOME, an ancestor of HOME, or a top-level folder would make "anywhere in the
  // project" mean "anywhere": treat it as no project zone at all.
  const segs = segsOf(projLc);
  const underHome = homesLc.find((h) => under(projLc, h) && projLc !== h);
  if (segs.length < 2 || homesLc.some((h) => under(h, projLc)) || (underHome && segsOf(projLc).length - segsOf(underHome).length < 2)) {
    projLc = null;
  }
  const PLc = lc(canon(P));
  const tmp = typeof tmpdir === 'string' && tmpdir.startsWith('/') ? canon(tmpdir) : null;
  return {
    P: canon(P),
    PLc,
    home,
    homesLc,
    proj: projLc ? projRaw : null,
    projLc,
    scopeProject: under(lc(projRaw), PLc), // the project dir is P or any folder inside it (worktrees, app/)
    isMain: !!isMain,
    tmpdir: tmp && inTempArea(lc(tmp)) ? tmp : null,
  };
}

// ---------------------------------------------------------------- temp zones

/** Is this absolute path an existing folder right now? (a cd to it cannot fail) */
export function isDirNow(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Anywhere under /private/tmp or /private/var/folders. */
export function inTempArea(l) {
  return l.startsWith('/private/tmp/') || l.startsWith('/private/var/folders/');
}

/** A place where deletion is allowed: temp areas, with a depth floor where it matters. */
export function isTempZone(l) {
  if (l.startsWith('/private/tmp/')) {
    const s = segsOf(l.slice('/private/tmp/'.length));
    if (s.length === 0) return false;
    // /private/tmp/claude-<n> holds the sessions of the Claude app: only below a session folder (s/<id>/<name>), and
    // never through a glob in the session position (R10-11: s/*/scratchpad reaches every session, running agents included).
    // The project output folders next to s hold the task output files of running workflows.
    if (/^claude-\d+$/.test(s[0])) return s[1] === 's' && s.length >= 4 && s[2] !== GLOB_NAME;
    return true;
  }
  if (l.startsWith('/private/var/folders/')) {
    // /private/var/folders/xx/yy/T/<name>: the user's temp folder ($TMPDIR). C (caches) and 0 belong to other programs, and so do
    // folders named like an app (com.apple.*, com.anthropic.*, com.tabs.app); a glob straight under T would reach all of them.
    const s = segsOf(l.slice('/private/var/folders/'.length));
    return s.length >= 4 && s[2] === 't' && !APP_TEMP_NAME.test(s[3]);
  }
  return false;
}

/** The name given to a glob segment in a place where a glob would reach other programs' folders (the Tmp root, a session slot). */
export const GLOB_NAME = 'com.glob-placeholder';
const APP_TEMP_NAME = /^(?:com|org|net|io|ai|app|dev|edu|gov)\.[a-z0-9]|^temporaryitems$|^nsird_|^cvmscache|^powerlog|^xpc\b/;

// ---------------------------------------------------------------- word expansion

export function resolveVar(p, st, env) {
  if (p.name === null || p.special) return null;
  if (env && env.debugTrap) return p.name === 'HOME' ? env.home : null; // a DEBUG, ERR or RETURN trap may change any variable before the next command
  const set = st.vars.get(p.name);
  if (set) {
    if (set.fresh) return '/private/tmp/guard-fresh-' + p.name.toLowerCase();
    // PWD=x sets the variable, but every cd afterwards sets it again to the new folder (or to unknown)
    if (p.name === 'PWD' && set.cwdAt !== undefined && set.cwdAt !== st.cwd) return st.cwd;
    return set.v;
  }
  if (p.name === 'HOME') return env.home;
  if (p.name === 'PWD') return st.cwd;
  if (p.name === 'TMPDIR') return env.tmpdir;
  return null;
}

/**
 * Expand a leading tilde: "~" is the HOME variable (an assignment made earlier in the command counts),
 * "~+" is the current folder, "~user" is that user's home. null = unknown ("~-", an unknown HOME).
 */
export function tildeText(t, st, env) {
  const m = /^~([^/]*)([\s\S]*)$/.exec(t);
  if (!m) return t;
  const u = m[1];
  if (u === '') {
    const h = resolveVar({ name: 'HOME' }, st, env);
    return typeof h === 'string' && h.startsWith('/') ? h + m[2] : null;
  }
  if (u === '+') return st.cwd ? st.cwd + m[2] : null;
  if (/^[A-Za-z0-9._-]+$/.test(u)) {
    for (const h of env.homesLc) if (h.slice(h.lastIndexOf('/') + 1) === lc(u)) return env.home + m[2];
    return '/Users/' + u + m[2];
  }
  return null; // ~-, ~1 ...
}

function globRegex(seg) {
  let re = '';
  seg = squeezeRuns(seg, '\u0001'); // a run of "*" would build ^.*.*.*...$ and backtrack exponentially
  for (const ch of seg) {
    if (ch === '\u0001') re += '.*';
    else if (ch === '\u0002' || ch === '\u0003') re += '.';
    else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp('^' + re + '$', 'i');
}

/** Mark glob characters with placeholders (\u0001 *, \u0002 ?, \u0003 [...]). A scan, not a regex: a long run of "[" stays linear. */
function markGlobs(t) {
  let out = '';
  let nc = t.indexOf(']');
  let ns = t.indexOf('/');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '*') out += '\u0001';
    else if (c === '?') out += '\u0002';
    else if (c === '[') {
      if (nc !== -1 && nc <= i) nc = t.indexOf(']', i + 1);
      if (ns !== -1 && ns <= i) ns = t.indexOf('/', i + 1);
      if (nc !== -1 && (ns === -1 || ns > nc)) {
        out += '\u0003';
        i = nc;
      } else out += c;
    } else out += c;
  }
  return out;
}

const escBraces = (t) => t.replace(/\{/g, '\u0004').replace(/\}/g, '\u0005').replace(/,/g, '\u0006');
const unescBraces = (t) => t.replace(/\u0004/g, '{').replace(/\u0005/g, '}').replace(/\u0006/g, ',');

/**
 * The path text of a word with variables filled in and glob characters marked, or null when something in
 * it is unknown. forBrace: braces in quoted text and in variable values are hidden so only real brace
 * expansion happens afterwards.
 */
export function wordTemplate(word, st, env, forBrace = false) {
  let s = '';
  const parts = word.parts;
  for (let k = 0; k < parts.length; k++) {
    const p = parts[k];
    if (p.k === 'lit') {
      if (p.q !== 0) {
        s += forBrace ? escBraces(p.v) : p.v;
        continue;
      }
      let t = p.v;
      if (k === 0 && t[0] === '~') {
        t = tildeText(t, st, env);
        if (t === null) return null;
      }
      s += markGlobs(t);
    } else if (p.k === 'var') {
      const v = resolveVar(p, st, env);
      if (v === null || v === undefined) return null;
      // an unquoted variable is split into words and globbed by the shell: its value is not one plain path
      if (p.q === 0 && /[\s*?[]/.test(v)) return null;
      // IFS was set in this command: the shell may split an unquoted value at other characters (IFS=, then $d)
      if (p.q === 0 && st.vars.has('IFS') && v !== '') return null;
      s += forBrace ? escBraces(v) : v;
    } else {
      return null; // command substitution, arithmetic, process substitution
    }
  }
  return s;
}

/**
 * Turn a word into canonical absolute path candidates, or null when the path is UNKNOWN.
 * Several candidates come back for "**" globs. Glob segments become the placeholder name "x".
 * When the path has a ".." the result also carries .raws: the same path before ".." was collapsed, so a
 * later realpath can follow a symlink the way the file system does.
 */
export function expandWord(word, st, env) {
  if (word.hasBrace) return null;
  if (word.static && word.value.includes('{}')) return null; // find's {} and xargs -I{}: filled in later
  const s = wordTemplate(word, st, env, false);
  if (s === null) return null;
  return expandString(s, st);
}

/** Like expandWord, but also performs brace expansion ({a,b}, {1..3}); null when unknown or too many alternatives. */
export function expandWordAll(word, st, env, limit = 64) {
  if (!word.hasBrace) return expandWord(word, st, env);
  const t = wordTemplate(word, st, env, true);
  if (t === null) return null;
  const alts = braceExpand(t, limit);
  if (!alts) return null;
  const out = [];
  for (const a of alts) {
    const r = expandString(unescBraces(a), st);
    if (!r) return null;
    for (const x of r) if (!out.includes(x)) out.push(x);
  }
  return out;
}

/** Bash brace expansion of a string (a{b,c}d, {1..3}, nested). Returns the list, or null when it is too large or too long. */
export function braceExpand(str, limit = 64) {
  if (str.length > 2000) return null;
  const out = [];
  const work = [str];
  let steps = 0;
  while (work.length) {
    if (++steps > 4 * limit + 16) return null;
    const cur = work.pop();
    const m = findBrace(cur);
    if (!m) {
      out.push(cur);
      if (out.length > limit) return null;
      continue;
    }
    for (let k = m.alts.length - 1; k >= 0; k--) work.push(cur.slice(0, m.start) + m.alts[k] + cur.slice(m.end + 1));
  }
  return out;
}

function findBrace(s) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '{') continue;
    let depth = 0;
    const alts = [];
    let last = i + 1;
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          alts.push(s.slice(last, j));
          if (alts.length > 1) return { start: i, end: j, alts };
          const r = /^(-?\d+)\.\.(-?\d+)$/.exec(alts[0]);
          if (r) {
            const a = parseInt(r[1], 10);
            const b = parseInt(r[2], 10);
            if (Math.abs(b - a) > 200) return { start: i, end: j, alts: ['\u0007'] };
            const list = [];
            for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? 1 : -1) list.push(String(v));
            return { start: i, end: j, alts: list };
          }
          const l = /^([A-Za-z])\.\.([A-Za-z])$/.exec(alts[0]);
          if (l) {
            const a = l[1].charCodeAt(0);
            const b = l[2].charCodeAt(0);
            const list = [];
            for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? 1 : -1) list.push(String.fromCharCode(v));
            return { start: i, end: j, alts: list };
          }
          break;
        }
      } else if (c === ',' && depth === 1) {
        alts.push(s.slice(last, j));
        last = j + 1;
      }
    }
  }
  return null;
}

/** The path part of expandWord: s may contain glob markers \u0001 (*), \u0002 (?), \u0003 ([..]). */
function expandString(s, st) {
  if (s === '') return null;
  if (s[0] !== '/') {
    if (!st.cwd) return null;
    s = st.cwd + '/' + s;
  }
  const dotdot = /(?:^|\/)\.\.(?:\/|$)/.test(s) && !/[\u0001-\u0003]/.test(s);
  const rawAbs = dotdot ? mapSys(s.normalize('NFC')) : null;
  const r = mapSys(path.posix.resolve(s.normalize('NFC')));
  const segs = r.split('/'); // segs[0] is ''
  let variants = [[]];
  for (let idx = 1; idx < segs.length; idx++) {
    const seg = segs[idx];
    if (!/[\u0001-\u0003]/.test(seg)) {
      for (const v of variants) v.push(seg);
      continue;
    }
    if (seg[0] === '.') return null; // ".*" and friends could match anything hidden
    if (seg === '\u0001\u0001') {
      // zsh "**": zero or more folders. Check both the removed and the "x" variant.
      const next = [];
      for (const v of variants) {
        next.push(v.slice());
        next.push([...v, 'x']);
      }
      variants = next.slice(0, 16);
      continue;
    }
    let name = 'x';
    if (idx === 3 && segs[1].toLowerCase() === 'private' && segs[2].toLowerCase() === 'tmp') {
      // directly under /private/tmp: a glob that could match claude-501 must be treated as that folder
      if (globRegex(seg).test('claude-501')) name = 'claude-501';
    }
    // a glob where it would reach other programs' folders: straight under $TMPDIR (/private/var/folders/xx/yy/T/*), or in the
    // session slot of the Claude folder (/private/tmp/claude-501/s/*)
    const s0 = segs.slice(0, 7).map((x) => x.toLowerCase());
    if (idx === 7 && s0[1] === 'private' && s0[2] === 'var' && s0[3] === 'folders' && s0[6] === 't') name = GLOB_NAME;
    if (idx === 5 && s0[1] === 'private' && s0[2] === 'tmp' && /^claude-\d+$/.test(s0[3]) && s0[4] === 's') name = GLOB_NAME;
    for (const v of variants) v.push(name);
  }
  const out = [];
  for (const v of variants) {
    const joined = '/' + v.join('/');
    if (!out.includes(joined)) out.push(joined);
  }
  if (rawAbs && out.length === 1) out.raws = [rawAbs];
  return out;
}

/** Candidates for a plain string (no variables). q = 0: globs and a leading ~ count. */
export function expandText(str, env, q = 0, cwd = null) {
  return expandWord(litWord(str, q), new State(cwd, new Map()), env);
}

// Time budget and cache of one evaluation (see beginEval). A command of many short words costs one file
// system call per word, so every real-path lookup counts against the budget and results are reused.
let evalDeadline = 0;
let realTicks = 0;
let realCache = new Map();
let existCache = new Map();

/** Start a new evaluation: forget cached real paths and set the time limit (ms since the epoch, 0 = none). */
export function beginEval(deadline) {
  evalDeadline = deadline || 0;
  realTicks = 0;
  realCache = new Map();
  existCache = new Map();
}

/** Throw when the evaluation is over its time budget (the shell caller turns any error into a block). */
export function checkBudget() {
  if (evalDeadline && Date.now() > evalDeadline) throw new Error('ran out of time checking this command (it is too large or too complex)');
}

/** The on-disk spelling of an existing path (APFS case folding and symlinks resolved), or null. */
function realExisting(p) {
  if (existCache.has(p)) return existCache.get(p);
  let r = null;
  try {
    r = mapSys(fs.realpathSync.native(p));
  } catch {
    r = null;
  }
  existCache.set(p, r);
  return r;
}

/** The real path of p (resolving symlinks, using the longest existing ancestor), or null. */
export function realOf(p) {
  if ((++realTicks & 15) === 0) checkBudget();
  if (realCache.has(p)) return realCache.get(p);
  const r = realOfUncached(p);
  realCache.set(p, r);
  return r;
}

function realOfUncached(p) {
  // /dev/stderr, /dev/fd/N and friends point at whatever the process has open: they are not files to resolve
  if (p.startsWith('/dev/')) return p;
  const whole = realExisting(p);
  if (whole !== null) return whole;
  let cur = p;
  const rest = [];
  for (let k = 0; k < 64; k++) {
    const parent = path.posix.dirname(cur);
    if (parent === cur) return null;
    rest.unshift(path.posix.basename(cur));
    cur = parent;
    // the parent folder is looked up once per evaluation, however many words sit in it
    const base = realExisting(cur);
    if (base !== null) return mapSys(path.posix.join(base, ...rest));
  }
  return null;
}

/** Run verdict(p) on the literal path and, when different, on the real path. */
function withReal(p, verdict, raw, ruleName) {
  const a = verdict(p);
  if (a) return a;
  const reals = [];
  const r1 = realOf(p);
  if (r1 && lc(r1) !== lc(p)) reals.push(r1);
  // raw: the path before ".." was collapsed. The file system resolves a symlink first and ".." after it.
  if (raw && lc(raw) !== lc(p)) {
    const r2 = realOf(raw);
    if (r2 && lc(r2) !== lc(p) && !reals.includes(r2)) reals.push(r2);
    // R10-2: ".." after a symlink goes to the parent of the link TARGET, not of the link: the path means something other than it
    // says (and other than the real path of the text without ".."). Refuse it; the caller can write the real path instead.
    if (r2 && ruleName && lc(r2) !== lc(r1 || p)) {
      return { rule: ruleName, reason: `${p} has ".." after a symlink, so the file system resolves it to ${r2}, not to the parent folder of the link. Use the real path without "..".` };
    }
  }
  for (const real of reals) {
    const b = verdict(real);
    if (b) return { rule: b.rule, reason: `${b.reason} (the path is a symlink to ${real})` };
  }
  return null;
}

// ---------------------------------------------------------------- deletion zones

const ARTIFACT_NAMES = new Set([
  'node_modules', 'dist', 'build', 'out', '.turbo', '.vite', '.cache', 'coverage', 'test-results',
  'playwright-report', 'release', 'tmp', '.next', 'storybook-static', '.parcel-cache',
]);

const DELETE_HINT = 'Delete only a literal absolute path inside a temp folder (/private/tmp, /private/var/folders), a build folder (node_modules, dist, build ...) or a deep folder of this project. Under /private/tmp/claude-501 only the session folders (s/<id>/...) are zones, and a single log file (rm -f /private/tmp/claude-501/name.log) may be removed. Under $TMPDIR delete a folder you made yourself (mktemp -d), not $TMPDIR/* or another program\'s folder.';

function deleteVerdictLiteral(p, recursive, env) {
  const l = lc(p);
  if (l === '/' || l === '') return { rule: 'delete-outside-zone', reason: `deleting "/" is never allowed. ${DELETE_HINT}` };
  const segs = segsOf(l);
  if (segs.includes('.git')) {
    if (recursive) return { rule: 'delete-outside-zone', reason: `recursive deletion inside a .git folder is never allowed (${p}).` };
    if (!segs[segs.length - 1].endsWith('.lock')) {
      return { rule: 'delete-outside-zone', reason: `only .lock files may be deleted inside a .git folder (${p}).` };
    }
  }
  if (isTempZone(l)) return null;
  // a single file straight under /private/tmp/claude-NNN (a log the brief names): a non-recursive delete cannot remove a folder tree
  if (!recursive && /^\/private\/tmp\/claude-\d+\/[^/]+$/.test(l) && !l.endsWith('/s') && !l.endsWith('/' + GLOB_NAME)) return null;
  if (env.projLc && under(l, env.projLc)) {
    const rel = segsOf(l.slice(env.projLc.length));
    if (rel.length < 3) {
      return { rule: 'delete-outside-zone', reason: `${p} is too shallow in the project folder (needs at least 3 levels below it). ${DELETE_HINT} To remove a git worktree, use git worktree remove <path> (without --force).` };
    }
    if (env.scopeProject) {
      if (rel[0] === '.claude') return { rule: 'delete-outside-zone', reason: `${p} is under the project's .claude folder, which is never deleted.` };
      if (rel[0] === 'refs') return { rule: 'delete-outside-zone', reason: `${p} is under refs/, which is never deleted.` };
      if (rel[0] === 'app') {
        const inner = rel.slice(1);
        if (inner[0] === '.claude' && inner[1] === 'worktrees') {
          return { rule: 'delete-outside-zone', reason: `${p} is inside the owner's locked session worktrees (app/.claude/worktrees), which are never touched.` };
        }
        const artifact = inner.some((s) => ARTIFACT_NAMES.has(s));
        // a stale git lock file (app/.git/index.lock) is the one non-build file that may be removed (non-recursive only; .git rules above)
        const gitLock = !recursive && inner.includes('.git') && inner[inner.length - 1].endsWith('.lock');
        if (!artifact && !gitLock) {
          return { rule: 'delete-outside-zone', reason: `${p} is in the owner's main checkout (app/). Only build folders (node_modules, dist, build ...) may be deleted there.` };
        }
      }
    }
    return null;
  }
  for (const h of env.homesLc) {
    const m = /^\.claude\/projects\/[^/]+\/memory\/[^/]+\.md$/.exec(under(l, h) ? l.slice(h.length + 1) : '');
    if (m) {
      if (recursive) return { rule: 'delete-outside-zone', reason: 'memory files may only be deleted without a recursive option.' };
      return null;
    }
  }
  return { rule: 'delete-outside-zone', reason: `${p} is outside the places where deletion is allowed. ${DELETE_HINT}` };
}

/** May this canonical path be deleted? Also checks where a symlink points. */
export function deleteVerdict(p, recursive, env, raw) {
  return withReal(p, (x) => deleteVerdictLiteral(x, recursive, env), raw, 'delete-outside-zone');
}

/** Deletion check on the literal path only (used by tripwire T1, which has no file system view). */
export function deleteVerdictPure(p, recursive, env) {
  return deleteVerdictLiteral(p, recursive, env);
}

// ---------------------------------------------------------------- secrets

const ENV_READ_OK = new Set(['.env.example', '.env.sample', '.env.template', '.env.defaults', '.env.dist']);
const ENV_WRITE_BLOCKED = new Set(['.env', '.env.local', '.env.development', '.env.production']);
const KEY_FILES = new Set(['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519']);
const KEY_EXT = ['.p12', '.pfx', '.keychain', '.keychain-db'];
const CLAUDE_APP_SECRETS = new Set([
  'local storage', 'indexeddb', 'session storage', 'webstorage', 'config.json', 'claude_desktop_config.json',
  'buddy-tokens.json', 'ant-did', 'ant-device-registry.json', 'bridge-state.json',
]);

const secretReason = (what) => ({ rule: 'secret', reason: `${what} is a secret or credential file and must not be read, copied, sourced or written.` });

/** Name-only secret rules (work even when the folder is unknown). base is the last path segment. */
export function secretByName(base, mode) {
  const b = lc(base);
  if (b === '.env' || b.startsWith('.env.')) {
    if (mode === 'write') return ENV_WRITE_BLOCKED.has(b) ? secretReason(base) : null;
    return ENV_READ_OK.has(b) ? null : secretReason(base);
  }
  if (KEY_FILES.has(b)) return secretReason(base);
  if (b === '.envrc' && mode !== 'write') return secretReason(base); // direnv files hold exported tokens
  if (KEY_EXT.some((e) => b.endsWith(e))) return secretReason(base);
  return null;
}

/**
 * macOS (APFS/HFS+) opens the same bytes through FILE/..namedfork/data and the resource fork through FILE/..namedfork/rsrc,
 * so a name-based secret rule must test FILE, not "data". Strip the trailing fork part (any case, with or without a fork name).
 */
export function stripFork(p) {
  if (typeof p !== 'string') return p;
  const low = p.toLowerCase();
  let from = 0;
  for (;;) {
    const i = low.indexOf('/..namedfork', from); // linear scan: no regex backtracking on a long run of slashes
    if (i < 0) return p;
    const after = low[i + 12];
    if (after === undefined || after === '/') {
      let start = i;
      while (start > 0 && low[start - 1] === '/') start--;
      return p.slice(0, start) || '/';
    }
    from = i + 1;
  }
}

/** Is this canonical path a secret path? mode is 'read' or 'write'. */
export function secretVerdict(p0, env, mode = 'read') {
  const p = stripFork(p0);
  const l = lc(p);
  const byName = secretByName(l.slice(l.lastIndexOf('/') + 1), mode);
  if (byName) return byName;
  let r = null;
  for (const h of env.homesLc) {
    if (under(l, h)) {
      r = segsOf(l.slice(h.length));
      break;
    }
  }
  if (!r || r.length === 0) return null;
  const [a, b, c] = r;
  const what = p;
  if (a === '.ssh') {
    const last = r[r.length - 1];
    if (r.length > 1 && (last.endsWith('.pub') || (r.length === 2 && last === 'known_hosts'))) return null;
    return secretReason(what);
  }
  if (a === '.aws' || a === '.codex' || a === '.cursor' || a === '.gnupg') return secretReason(what);
  if (a === '.config' && (b === 'gh' || b === 'gcloud' || b === 'op' || b === 'hub' || (b === 'git' && c === 'credentials'))) return secretReason(what);
  if (a === '.azure' || a === '.oci' || a === '.pgpass' || a === '.vault-token' || a === '.my.cnf' || a === '.s3cfg' || a === '.boto') return secretReason(what);
  if ((a === '.cargo' && b && b.startsWith('credentials')) || (a === '.gem' && b === 'credentials') || (a === '.terraform.d' && b && b.startsWith('credentials'))) return secretReason(what);
  // more credential and history stores (round 7): shell history often holds typed tokens; CLIs keep login tokens in their own folders
  if (a === '.zsh_history' || a === '.bash_history' || a === '.yarnrc.yml' || a === '.vercel' || a === '.wrangler' || a === '.huggingface' || a === '.doctl' || a === '.npm-credentials') return secretReason(what);
  if (a === '.config' && b && /^(?:doctl|netlify|rclone|wrangler|\.wrangler|configstore|heroku|pip|hf|huggingface|stripe|railway|fly|flyctl|turso)$/.test(b)) return secretReason(what);
  if (a === '.pip' || a === '.fly' || (a === '.cache' && b === 'huggingface' && c === 'token')) return secretReason(what);
  // round 10: more credential stores and history files
  if (['.python_history', '.psql_history', '.sentryclirc', '.databrickscfg', '.dockercfg', '.envrc', '.mysql_history', '.node_repl_history', '.sqlite_history', '.lesshst'].includes(a)) return secretReason(what);
  if (a === '.config' && b === 'glab-cli') return secretReason(what);
  if (a === '.m2' && b && b.startsWith('settings')) return secretReason(what);
  if (a === '.gradle' && b === 'gradle.properties') return secretReason(what);
  if (a === 'library' && b === 'application support' && c && /^(?:bravesoftware|microsoft edge|arc|slack|discord|vivaldi|opera|google)$/.test(c) && c !== 'google') return secretReason(what);
  if (a === 'library' && b === 'application support' && c === 'google' && r[3] && /^chrome/.test(r[3])) return secretReason(what); // Chrome Beta, Canary, Dev
  if (a === '.kube' && b === 'config') return secretReason(what);
  if (a === '.docker' && b === 'config.json') return secretReason(what);
  if (['.netrc', '.npmrc', '.pypirc', '.git-credentials', '.claude.json'].includes(a)) return secretReason(what);
  if (a === '.claude' && b === '.credentials.json') return secretReason(what);
  if (a === 'library') {
    if (b === 'keychains' || b === 'cookies' || b === 'safari') return secretReason(what);
    if (b === 'application support') {
      if (c === 'google' && r[3] === 'chrome') return secretReason(what);
      if (c === 'firefox') return secretReason(what);
      if (c === 'claude' && r.length >= 4) {
        const d = r[3];
        // Cookies*, and the whole Network folder (Network/Cookies is the real cookie database)
        if (d.startsWith('cookies') || d === 'network' || d === 'partitions' || CLAUDE_APP_SECRETS.has(d) || r.slice(3).some((x) => x.startsWith('cookies') || x === 'network' || CLAUDE_APP_SECRETS.has(x))) return secretReason(what); // also inside Partitions/NAME/
      }
    }
  }
  if (env.scopeProject && (a === '.boathouse' || a === '.grokbot-clone')) return secretReason(what);
  return null;
}

// Folders that hold secrets, relative to HOME. A recursive tool (grep -r, tar, cp -R ...) pointed at one of
// them, or at any folder above one, would read or copy the secrets.
const SECRET_ROOTS = [
  '.ssh', '.aws', '.codex', '.cursor', '.gnupg', '.config/gh', '.config/git', '.config/gcloud', '.config/op', '.azure',
  '.kube', '.docker', '.claude', '.cargo', '.terraform.d', '.cache/huggingface', '.m2', '.gradle', '.config/glab-cli', '.vercel', '.wrangler', '.huggingface', 'library/keychains', 'library/cookies', 'library/safari',
  'library/application support/google/chrome', 'library/application support/firefox', 'library/application support/claude',
];
const SECRET_ROOTS_PROJECT = ['.boathouse', '.grokbot-clone'];

/**
 * R10-4/R10-5: the secret places as a tree, for matching a path that holds globs. Paths are relative to HOME, lower case.
 * sub = true: everything below is secret. A segment that ends in "*" is a prefix (cookies*). Keep in step with secretVerdict().
 */
const SECRET_REPS = [
  ['.ssh', 1], ['.aws', 1], ['.codex', 1], ['.cursor', 1], ['.gnupg', 1], ['.azure', 1], ['.oci', 1], ['.vercel', 1], ['.wrangler', 1],
  ['.huggingface', 1], ['.doctl', 1], ['.pip', 1], ['.fly', 1], ['.kube/config', 0], ['.docker/config.json', 0],
  ['.config/gh', 1], ['.config/gcloud', 1], ['.config/op', 1], ['.config/hub', 1], ['.config/git/credentials', 0], ['.config/glab-cli', 1],
  ['.config/doctl', 1], ['.config/netlify', 1], ['.config/rclone', 1], ['.config/wrangler', 1], ['.config/.wrangler', 1], ['.config/configstore', 1],
  ['.config/heroku', 1], ['.config/pip', 1], ['.config/hf', 1], ['.config/huggingface', 1], ['.config/stripe', 1], ['.config/railway', 1],
  ['.config/fly', 1], ['.config/flyctl', 1], ['.config/turso', 1],
  ['.cargo/credentials*', 0], ['.gem/credentials', 0], ['.terraform.d/credentials*', 0], ['.cache/huggingface/token', 0],
  ['.m2/settings*', 0], ['.gradle/gradle.properties', 0], ['.claude/.credentials.json', 0],
  ['.netrc', 0], ['.npmrc', 0], ['.pypirc', 0], ['.git-credentials', 0], ['.claude.json', 0], ['.pgpass', 0], ['.vault-token', 0], ['.my.cnf', 0],
  ['.s3cfg', 0], ['.boto', 0], ['.zsh_history', 0], ['.bash_history', 0], ['.yarnrc.yml', 0], ['.npm-credentials', 0], ['.envrc', 0],
  ['.python_history', 0], ['.psql_history', 0], ['.sentryclirc', 0], ['.databrickscfg', 0], ['.dockercfg', 0],
  ['library/keychains', 1], ['library/cookies', 1], ['library/safari', 1],
  ['library/application support/bravesoftware', 1], ['library/application support/microsoft edge', 1], ['library/application support/arc', 1],
  ['library/application support/slack', 1], ['library/application support/discord', 1], ['library/application support/vivaldi', 1],
  ['library/application support/opera', 1], ['library/application support/firefox', 1], ['library/application support/google/chrome*', 1],
  ['library/application support/claude/cookies*', 1], ['library/application support/claude/network', 1],
  ['library/application support/claude/local storage', 1], ['library/application support/claude/indexeddb', 1],
  ['library/application support/claude/session storage', 1], ['library/application support/claude/webstorage', 1],
  ['library/application support/claude/config.json', 0], ['library/application support/claude/claude_desktop_config.json', 0],
  ['library/application support/claude/buddy-tokens.json', 0], ['library/application support/claude/ant-did', 1],
  ['library/application support/claude/ant-device-registry.json', 0], ['library/application support/claude/bridge-state.json', 0],
  ['library/application support/claude/partitions', 1],
].map(([p, sub]) => ({ segs: p.split('/'), sub: !!sub }));
const SECRET_REPS_PROJECT = [['.boathouse', 1], ['.grokbot-clone', 1]].map(([p, sub]) => ({ segs: p.split('/'), sub: !!sub }));

/** Does one glob segment (with the markers of markGlobs: \u0001 star, \u0002 question mark, \u0003 bracket) match this name? */
function globSegMatches(gseg, name) {
  if (!/[\u0001-\u0003]/.test(gseg)) return lc(gseg) === name;
  // a leading star or question mark does not match a name that starts with a dot; a bracket might
  if (name[0] === '.' && (gseg[0] === '\u0001' || gseg[0] === '\u0002')) return false;
  let re = '';
  for (const ch of squeezeRuns(gseg.slice(0, 256), '\u0001')) {
    if (ch === '\u0001') re += '.*';
    else if (ch === '\u0002' || ch === '\u0003') re += '.';
    else re += lc(ch).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  try {
    return new RegExp('^' + re + '$').test(name);
  } catch {
    return false;
  }
}

function repSegMatches(gseg, rseg) {
  if (!rseg.endsWith('*')) return globSegMatches(gseg, rseg);
  const base = rseg.slice(0, -1);
  if (!/[\u0001-\u0003]/.test(gseg)) return lc(gseg).startsWith(base);
  return [base, base + '.binarycookies', base + '.sqlite', base + '-journal', base + '.json', base + '.toml'].some((n) => globSegMatches(gseg, n));
}

/**
 * A path whose segments hold globs (markers as in markGlobs), absolute: could it name a secret place?
 * 'secret' = some match is a secret file or folder (or inside one); 'ancestor' = some match is a folder that holds secrets
 * (what a recursive tool would walk); null = neither.
 */
export function globSecretKind(template, env) {
  if (template[0] !== '/') return null;
  const gs = template.split('/').filter(Boolean);
  if (gs.length > 40) return null;
  let anc = false;
  for (const h of env.homesLc) {
    const hs = segsOf(h);
    for (const rep of env.scopeProject ? [...SECRET_REPS, ...SECRET_REPS_PROJECT] : SECRET_REPS) {
      const full = [...hs, ...rep.segs];
      const m = full.length;
      const n = gs.length;
      let ok = true;
      for (let i = 0; i < Math.min(n, m) && ok; i++) ok = i < hs.length ? globSegMatches(gs[i], full[i]) : repSegMatches(gs[i], full[i]);
      if (!ok) continue;
      if (n >= m) {
        if (rep.sub || n === m) return 'secret';
      } else anc = true;
    }
    // "/", "/Users", HOME and the folders above a secret one: a recursive tool walks into the secrets
    if (gs.length <= hs.length) {
      let ok = true;
      for (let i = 0; i < gs.length && ok; i++) ok = globSegMatches(gs[i], hs[i]);
      if (ok) anc = true;
    }
  }
  // a glob in a folder name in front of a secret tail: ~/*/.aws/credentials
  for (let k = 0; k < gs.length - 2; k++) {
    if (!/[\u0001-\u0003]/.test(gs[k])) continue;
    const tail = gs.slice(k + 1);
    if (tail.some((s) => /[\u0001-\u0003]/.test(s))) continue;
    for (const h of env.homesLc) if (secretVerdict(h + '/' + tail.join('/'), env, 'read')) return 'secret';
  }
  return anc ? 'ancestor' : null;
}

/** Is canonical lower-case path l a secret folder, HOME itself, or a folder above one (so it contains secrets)? */
export function isSecretAncestor(l, env) {
  if (l === '/' || l === '/users') return true;
  for (const h of env.homesLc) {
    if (l === h) return true;
    if (!under(l, h) && !h.startsWith(l + '/')) continue;
    for (const root of env.scopeProject ? [...SECRET_ROOTS, ...SECRET_ROOTS_PROJECT] : SECRET_ROOTS) {
      const full = h + '/' + root;
      if (l === full || full.startsWith(l + '/')) return true;
    }
  }
  return false;
}

/** Dot-glob right under HOME (".*", ".s*") could match secret folders: treat it as one when reading. */
export function dotGlobUnderHome(word, env) {
  if (!word.hasGlob) return false;
  const raw = word.raw;
  return /^(?:~|\$HOME|\$\{HOME\})\/\.[^/]*[*?[]/.test(raw) || env.homesLc.some((h) => lc(raw).startsWith(h + '/.') && /[*?[]/.test(lc(raw).slice(h.length + 2).split('/')[0]));
}

// ---------------------------------------------------------------- write zones

const HOME_CLAUDE_WRITE_DIRS = new Set(['projects', 'skills', 'agents', 'commands', 'plans']);
const SYSTEM_PREFIXES = ['/system', '/library', '/applications', '/bin', '/sbin', '/private/etc', '/opt', '/volumes', '/users', '/usr', '/private/var'];

function writeVerdictLiteral(p, env) {
  const l = lc(p);
  const sec = secretVerdict(p, env, 'write');
  if (sec) return sec;
  if (/^\/dev\/r?disk/.test(l)) return { rule: 'raw-disk', reason: `${p} is a raw disk device; writing to it destroys data.` };
  if (l === '/dev/null' || l === '/dev/stdout' || l === '/dev/stderr' || l === '/dev/tty' || /^\/dev\/fd\/\d+$/.test(l)) return null;
  const blocked = (what) => ({ rule: 'write-outside-zone', reason: `${p} is ${what}. Write only inside the project folder, a temp folder (/private/tmp) or the allowed Claude folders.` });
  // The project's own .claude folder: only the main session may change it.
  if (env.scopeProject && under(l, env.PLc + '/.claude')) {
    return env.isMain ? null : { rule: 'protected-config', reason: `${p} is in the project's .claude folder. Only the main session may change it; a subagent must report what it needs.` };
  }
  // Git hooks and git config make the owner's next git command run a program: a subagent may not write them
  // (worktree git folders share the main repository's hooks and config).
  if (!env.isMain && env.projLc && under(l, env.projLc)) {
    const gs = segsOf(l.slice(env.projLc.length));
    const gi = gs.indexOf('.git');
    if (gi >= 0 && gi + 1 < gs.length && /^(?:hooks|config|config\.worktree|info|modules|worktrees)$/.test(gs[gi + 1]) && (gs[gi + 1] !== 'worktrees' || gs.slice(gi + 2).some((x) => /^(?:hooks|config|config\.worktree|info)$/.test(x)))) {
      return { rule: 'protected-config', reason: `${p} is part of a git folder (hooks or config). A hook or a config setting makes the owner's next git command run a program, so only the main session may change it; a subagent must report what it needs.` };
    }
  }
  if (env.projLc && under(l, env.projLc)) return null;
  if (inTempArea(l)) return null;
  for (const h of env.homesLc) {
    if (!under(l, h)) continue;
    const r = segsOf(l.slice(h.length));
    // the Node binaries the guard launcher runs: replacing one turns the guard off
    // (the bin folder itself too: a copy, move, link or unpack into it names the program inside it)
    if (r[0] === '.nvm' && r[1] === 'versions' && r.length >= 5 && r[4] === 'bin' && (r.length === 5 || /^(?:node|npm|npx|corepack)$/.test(r[5]))) { // r[3] is the version folder
      return { rule: 'write-outside-zone', reason: `${p} is a Node.js program that runs the guard and your tools. Do not replace it.` };
    }
    if (r[0] === '.nvm') return null; // the Node version manager installs itself here (git clone, nvm install)
    if (r[0] === '.claude') {
      if (r.length === 2 && r[1] === 'claude.md') return null;
      if (r.length === 2 && (r[1] === 'settings.json' || r[1] === 'settings.local.json')) {
        return env.isMain ? null : { rule: 'protected-config', reason: `${p} holds Claude settings. Only the main session may change it.` };
      }
      if (r.length >= 2 && HOME_CLAUDE_WRITE_DIRS.has(r[1])) return null;
    }
    return blocked('in the home folder, outside the project');
  }
  // Programs found on PATH (node, gh, git, pnpm ...) live here, and the folder belongs to the user: replacing one would
  // swap the guard's own runtime or a tool for any program. Install tools with a package manager instead.
  if (/^\/usr\/local\/(?:bin|sbin|lib|libexec|opt|cellar|homebrew|etc)(?:\/|$)/.test(l) || /^\/opt\/homebrew(?:\/|$)/.test(l)) {
    return blocked('where the programs on PATH live (replacing one could switch off the guard)');
  }
  if (l === '/usr/local' || l.startsWith('/usr/local/')) return null;
  if (SYSTEM_PREFIXES.some((s) => under(l, s))) return blocked('in a system folder');
  if (l.startsWith('/dev/')) return blocked('a device file');
  return blocked('outside the places where writing is allowed');
}

/** May this canonical path be written (redirect target, cp/mv destination, file tool)? */
export function writeVerdict(p, env, raw) {
  return withReal(p, (x) => writeVerdictLiteral(x, env), raw, 'write-outside-zone');
}
