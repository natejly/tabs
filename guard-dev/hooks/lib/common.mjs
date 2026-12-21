// tool-guard shared helpers: the Block exception, argument splitting, small word utilities.

import { resolveVar } from './paths.mjs';

/** Thrown by a rule to stop the walk with a verdict. */
export class Block extends Error {
  constructor(rule, reason) {
    super(reason);
    this.rule = rule;
    this.reason = reason;
  }
}

export function block(rule, reason) {
  throw new Block(rule, reason);
}

/** Strip trailing slashes with a loop: the regex /\/+$/ is quadratic on a long run of slashes. */
export function trimSlashes(s) {
  let e = s.length;
  while (e > 0 && s.charCodeAt(e - 1) === 47) e--;
  return e === s.length ? s : s.slice(0, e);
}

/** Collapse runs of the same character c into one, with a loop (used for "*" in glob patterns). */
export function squeezeRuns(s, c) {
  let out = '';
  let prev = '';
  for (const ch of s) {
    if (ch === c && prev === c) continue;
    out += ch;
    prev = ch;
  }
  return out;
}

/** Static value of each word, or null when the word is not fully literal. */
export const vals = (args) => args.map((w) => (w.static ? w.value : null));

// Matches secret-looking words inside a variable name, splitting on _ and camelCase edges
// so that KEYBOARD_LAYOUT or AUTHOR do not match but API_KEY, GH_TOKEN, apiKey do.
const SECRET_WORD_RE = /^(?:KEYS?|TOKENS?|SECRETS?|PASSWORD|PASSWD|PWD|CREDENTIALS?|AUTH|COOKIES?|SESSION|APIKEY|ACCESSKEY|PRIVATEKEY|PASS|PASSPHRASE)$/;
const SECRET_SUFFIX_RE = /(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|COOKIE|SESSION)S?$/;
export const SECRET_VAR_RE = {
  test(name) {
    const s = String(name);
    const words = s
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toUpperCase()
      .split(/[^A-Z0-9]+/)
      .filter(Boolean);
    if (words.some((w) => SECRET_WORD_RE.test(w) && w !== 'PWD')) return true;
    // round 10: PASSPHRASE, a personal access token (PAT), and connection strings that hold a password (DATABASE_URL)
    if (words.some((w) => w === 'PASSPHRASE' || w === 'PAT' || w === 'DSN')) return true;
    if (/(?:^|[^A-Z])(?:DATABASE|DB|REDIS|MONGO|MONGODB|POSTGRES|POSTGRESQL|MYSQL|AMQP|BROKER|CACHE)_?(?:URL|URI)$/.test(s.toUpperCase())) return true;
    return words.some((w) => w.length > 3 && SECRET_SUFFIX_RE.test(w) && /^(?:APIKEY|ACCESSKEY|PRIVATEKEY|AUTHTOKEN|[A-Z]*(?:TOKEN|SECRET|PASSWORD))$/.test(w));
  },
};

// GNU coreutils and friends installed with a "g" prefix (Homebrew). Every one that can delete, overwrite
// or run something is mapped to its base name so the same rule applies.
const G_TOOLS = {
  grm: 'rm', gmv: 'mv', gcp: 'cp', gln: 'ln', ginstall: 'install', gchmod: 'chmod',
  gchown: 'chown', gshred: 'shred', gtimeout: 'timeout', gfind: 'find', gxargs: 'xargs',
  gdd: 'dd', gtruncate: 'truncate', gtee: 'tee', gtar: 'tar', gsed: 'sed', gunlink: 'unlink', grmdir: 'rmdir',
  bsdtar: 'tar', gnutar: 'tar', gtouch: 'touch', gchgrp: 'chgrp', gnohup: 'nohup', gnice: 'nice', gstdbuf: 'stdbuf', gdirname: 'dirname',
  gcat: 'cat', gbase64: 'base64', gtail: 'tail', ghead: 'head', gmkdir: 'mkdir', gsplit: 'split',
  gsync: 'sync', genv: 'env', gexpr: 'expr', gprintenv: 'printenv', gkill: 'kill', gps: 'ps', gzip: 'gzip',
  // zsh/files builtins (after "zmodload zsh/files"): the same commands under another spelling
  zf_rm: 'rm', zf_mv: 'mv', zf_ln: 'ln', zf_chmod: 'chmod', zf_chown: 'chown', zf_mkdir: 'mkdir', zf_rmdir: 'rmdir', zf_chgrp: 'chgrp', zf_sync: 'sync',
  fdfind: 'fd',
};

/** Basename, lower case, GNU g-prefix mapped to the base name. */
export function normName(value) {
  const b = value.slice(value.lastIndexOf('/') + 1).toLowerCase();
  return G_TOOLS[b] || b;
}

const EMPTY = new Set();

/**
 * Split arguments into options and operands. Options are static words that start with "-"
 * (up to "--"). withArg: options that take the next word as their value.
 * Returns { opts: string[], optArgs: Map<string, Word>, operands: Word[] }.
 */
export function splitArgs(args, withArg = EMPTY) {
  const opts = [];
  const optArgs = new Map();
  const operands = [];
  let dd = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (dd) {
      operands.push(w);
      continue;
    }
    if (w.static && w.value === '--') {
      dd = true;
      continue;
    }
    if (w.static && w.value.length > 1 && w.value[0] === '-') {
      opts.push(w.value);
      if (withArg.has(w.value) && i + 1 < args.length) {
        optArgs.set(w.value, args[i + 1]);
        i++;
      }
      continue;
    }
    operands.push(w);
  }
  return { opts, optArgs, operands };
}

/** Is there a short option cluster (single dash) that contains any of the letters? */
export const hasShort = (opts, letters) => opts.some((o) => o[0] === '-' && o[1] !== '-' && [...letters].some((c) => o.includes(c, 1)));

export const hasLong = (opts, name) => opts.includes(name);

/**
 * The string a word expands to, using known variables, or null when it is not known.
 * Unlike expandWord this keeps relative text as it is (no path resolution).
 */
export function wordString(word, st, env) {
  let s = '';
  for (let k = 0; k < word.parts.length; k++) {
    const p = word.parts[k];
    if (p.k === 'lit') {
      let t = p.v;
      if (k === 0 && p.q === 0 && t[0] === '~') {
        const m = /^~([^/]*)([\s\S]*)$/.exec(t);
        if (m[1] !== '') return null;
        t = env.home + m[2];
      }
      s += t;
    } else if (p.k === 'var') {
      const v = resolveVar(p, st, env);
      if (v === null || v === undefined) return null;
      s += v;
    } else {
      return null;
    }
  }
  return s;
}

/**
 * Names of the variables a word expands (for the secret-variable rule). ${NAME:+word} and ${#NAME}
 * never print the value (only "word" or a length), so they are skipped.
 */
export function varNames(word) {
  const out = [];
  for (const p of word.parts) {
    if (p.k !== 'var') continue;
    if (p.complex && typeof p.raw === 'string' && (/^[A-Za-z_]\w*:?\+[^$`]*$/.test(p.raw) || /^#[A-Za-z_]\w*$/.test(p.raw))) continue;
    out.push(p.name || p.raw || '');
  }
  return out;
}

/** Value of a constant integer expression ("0", "1+2", "-(3*2)"), or null when it is anything else. No eval. */
export function evalArith(expr) {
  const s = String(expr).replace(/\s+/g, '');
  if (s === '' || s.length > 200 || !/^[\d+\-*/%()]+$/.test(s)) return null;
  let i = 0;
  const fail = Symbol('fail');
  const factor = () => {
    const c = s[i];
    if (c === '-' || c === '+') {
      i++;
      const v = factor();
      return v === fail ? fail : c === '-' ? -v : v;
    }
    if (c === '(') {
      i++;
      const v = sum();
      if (v === fail || s[i] !== ')') return fail;
      i++;
      return v;
    }
    const m = /^\d+/.exec(s.slice(i));
    if (!m) return fail;
    i += m[0].length;
    return parseInt(m[0], 10);
  };
  const product = () => {
    let v = factor();
    while (v !== fail && (s[i] === '*' || s[i] === '/' || s[i] === '%')) {
      const op = s[i++];
      const r = factor();
      if (r === fail) return fail;
      if (op === '*') v *= r;
      else if (r === 0) return fail;
      else v = op === '/' ? Math.trunc(v / r) : v % r;
    }
    return v;
  };
  const sum = () => {
    let v = product();
    while (v !== fail && (s[i] === '+' || s[i] === '-')) {
      const op = s[i++];
      const r = product();
      if (r === fail) return fail;
      v = op === '+' ? v + r : v - r;
    }
    return v;
  };
  const v = sum();
  return v === fail || i !== s.length ? null : v;
}
