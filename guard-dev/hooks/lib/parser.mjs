// tool-guard parser: a tokenizer and recursive-descent parser for a bash/zsh subset.
//
// It never executes anything. It turns a command string into an AST that the rules
// (rules.mjs) walk. Anything it cannot handle throws ParseError, and the guard then
// fails closed for shell tools.
//
// AST nodes (all have a "t" field):
//   seq      { items: [{ node, bg }] }
//   andor    { items: [node...], ops: ['&&' | '||'...] }
//   pipe     { stages: [node...], neg }
//   simple   { assigns: [{ name, append, value: Word }], words: [Word...], redirs: [Redir...] }
//   subshell { body, redirs }       group { body, redirs }
//   if       { branches: [{ cond, body }], else }
//   loop     { cond, body }         (while / until)
//   for      { name, words, body, asts }   (for / select / arithmetic for)
//   case     { word, clauses: [{ patterns, body }] }
//   func     { name, body }
//   cond     { words }              ([[ ... ]])
//   arith    { asts }               (( ... ))
//
// A Word is { parts, raw, static, value, hasExpansion, hasGlob, hasBrace, tilde, plain, shape }.
// parts: { k: 'lit', v, q }  q = 0 unquoted, 1 single-quoted or escaped, 2 double-quoted
//        { k: 'var', name, q, special?, complex?, raw?, asts? }
//        { k: 'sub', kind: 'cmd' | 'arith' | 'proc-in' | 'proc-out', asts, q }

export class ParseError extends Error {}

const META = new Set([' ', '\t', '\r', '\n', ';', '&', '|', '<', '>', '(', ')']);
const STOP = new Set([...META, '\\', "'", '"', '$', '`']);
const isDigit = (c) => c !== undefined && c >= '0' && c <= '9';
const isNameStart = (c) => c !== undefined && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_');
const isNameChar = (c) => isNameStart(c) || isDigit(c);

const MAX_SUBS = 600; // total substitutions per command
const MAX_DEPTH = 40; // substitution nesting

/** Unquoted * ? or a [...] pair. An index scan, not a regex: a long run of "[" must not take quadratic time. */
function hasGlobChars(shape) {
  if (shape.includes('*') || shape.includes('?')) return true;
  const o = shape.indexOf('[');
  return o >= 0 && shape.indexOf(']', o + 1) > o;
}

/** Build a Word from its parts. */
export function finishWord(parts, raw) {
  let shape = '';
  let stat = true;
  let value = '';
  let plain = true;
  for (const p of parts) {
    if (p.k === 'lit') {
      value += p.v;
      if (p.q === 0) shape += p.v;
      else {
        shape += '\u0000'; // quoted material: never a glob, brace or tilde
        plain = false;
      }
    } else {
      stat = false;
      plain = false;
      shape += '\u0002'; // an expansion
    }
  }
  return {
    parts,
    raw,
    static: stat,
    value: stat ? value : null,
    hasExpansion: !stat,
    hasGlob: hasGlobChars(shape),
    hasBrace: /\{[^{}]*,[^{}]*\}|\{[^{}]*\.\.[^{}]*\}/.test(shape),
    tilde: shape[0] === '~',
    plain,
    shape,
  };
}

/** A synthetic word. q = 0 treats the text as unquoted (globs and tilde count), q = 1 as quoted. */
export function litWord(str, q = 1) {
  return finishWord([{ k: 'lit', v: str, q }], str);
}

/** A word that stands for "something unknown" (used for find's {} and xargs input). */
export function unknownWord(raw = '?') {
  return finishWord([{ k: 'var', name: null, complex: true, raw, q: 0 }], raw);
}

export function parse(src, deadline = 0) {
  return new Parser(src, { subs: 0, depth: 0, ticks: 0, deadline }).parseProgram();
}

const REDIR_OPS = new Set(['<', '>', '>>', '>|', '<>', '&>', '&>>', '>&', '<&', '<<', '<<-', '<<<']);

export class Parser {
  constructor(src, shared) {
    this.s = src;
    this.n = src.length;
    this.i = 0;
    this._pk = null;
    this.pending = []; // here-docs waiting for their body
    this.shared = shared;
  }

  err(msg) {
    throw new ParseError(`${msg} (at offset ${this.i})`);
  }

  // ---------------------------------------------------------------- lexer

  /** Read the token that starts at or after index i0. Pure apart from building sub-ASTs. */
  lex(i0) {
    const s = this.s;
    const n = this.n;
    let i = i0;
    for (;;) {
      if (i >= n) return { type: 'eof', end: n };
      const c = s[i];
      if (c === ' ' || c === '\t' || c === '\r') {
        i++;
        continue;
      }
      if (c === '\\' && s[i + 1] === '\n') {
        i += 2;
        continue;
      }
      if (c === '#') {
        // a comment: "#" at the start of a word
        while (i < n && s[i] !== '\n') i++;
        continue;
      }
      break;
    }
    const c = s[i];
    if (c === '\n') return { type: 'nl', end: i + 1 };

    // optional fd number in front of a redirection: 2>file
    let fd = null;
    let j = i;
    if (isDigit(c)) {
      let k = i;
      while (k < n && isDigit(s[k])) k++;
      if ((s[k] === '<' || s[k] === '>') && s[k + 1] !== '(') {
        fd = s.slice(i, k);
        j = k;
      }
    }
    const d = s[j];
    const d2 = s[j + 1];
    const d3 = s[j + 2];
    const op = (v, len) => ({ type: 'op', v, end: j + len });
    const redir = (v, len) => ({ type: 'redir', op: v, fd, end: j + len });
    switch (d) {
      case ';':
        if (d2 === ';') return d3 === '&' ? op(';;&', 3) : op(';;', 2);
        if (d2 === '&') return op(';&', 2);
        return op(';', 1);
      case '&':
        if (d2 === '&') return op('&&', 2);
        if (d2 === '>') {
          // zsh clobber forms &>! and &>>! (and &>>|): the same redirect with a one-character tail
          if (d3 === '>') return s[j + 3] === '!' || s[j + 3] === '|' ? redir('&>>', 4) : redir('&>>', 3);
          return d3 === '!' || d3 === '|' ? redir('&>', 3) : redir('&>', 2);
        }
        return op('&', 1);
      case '|':
        if (d2 === '|') return op('||', 2);
        if (d2 === '&') return op('|&', 2);
        return op('|', 1);
      case '(':
        return op('(', 1);
      case ')':
        return op(')', 1);
      case '<':
        if (d2 === '(') break; // process substitution: a word
        if (d2 === '<') {
          if (d3 === '<') return redir('<<<', 3);
          if (d3 === '-') return redir('<<-', 3);
          return redir('<<', 2);
        }
        if (d2 === '&') return redir('<&', 2);
        if (d2 === '>') return redir('<>', 2);
        return redir('<', 1);
      case '>':
        if (d2 === '(') break;
        // zsh clobber forms: >! >>! >>| >&! >>&! (the "!" or "|" only lifts NO_CLOBBER; the target is the next word)
        if (d2 === '>') {
          if (d3 === '!' || d3 === '|') return redir('>>', 3);
          if (d3 === '&') return s[j + 3] === '!' || s[j + 3] === '|' ? redir('>&', 4) : redir('>&', 3);
          return redir('>>', 2);
        }
        if (d2 === '&') return d3 === '!' || d3 === '|' ? redir('>&', 3) : redir('>&', 2);
        if (d2 === '|' || d2 === '!') return redir('>|', 2);
        return redir('>', 1);
      default:
        break;
    }
    const r = this.readWord(i);
    if (r.end <= i) this.err('unexpected character');
    return { type: 'word', word: r.word, end: r.end };
  }

  peek() {
    if (this._pk && this._pk.start === this.i) return this._pk;
    const start = this.i;
    const t = this.lex(start);
    t.start = start;
    this._pk = t;
    return t;
  }

  next() {
    const t = this.peek();
    this.i = t.end;
    this._pk = null;
    if (t.type === 'nl' && this.pending.length) this.readHeredocBodies();
    return t;
  }

  skipNl() {
    while (this.peek().type === 'nl') this.next();
  }

  /** Read one word starting exactly at i0. Returns { word, end }. */
  readWord(i0) {
    const s = this.s;
    const n = this.n;
    let i = i0;
    const parts = [];
    const pushLit = (t, q) => {
      const last = parts[parts.length - 1];
      if (last && last.k === 'lit' && last.q === q) last.v += t;
      else parts.push({ k: 'lit', v: t, q });
    };
    while (i < n) {
      const c = s[i];
      if (META.has(c)) {
        const prev = parts[parts.length - 1];
        if ((c === '<' || c === '>') && s[i + 1] === '(' && (i === i0 || (prev && prev.k === 'sub' && prev.kind.startsWith('proc')))) {
          const r = this.parseSubAt(i + 2);
          parts.push({ k: 'sub', kind: c === '<' ? 'proc-in' : 'proc-out', asts: [r.ast], q: 0 });
          i = r.end;
          continue;
        }
        if (c === '(' && parts.length === 1 && parts[0].k === 'lit' && parts[0].q === 0 && /^[A-Za-z_][A-Za-z0-9_]*\+?=$/.test(parts[0].v)) {
          // array assignment: NAME=(a b c). Only the substitutions inside matter.
          i++;
          const asts = [];
          for (;;) {
            while (i < n && (s[i] === ' ' || s[i] === '\t' || s[i] === '\n' || s[i] === '\r')) i++;
            if (i >= n) this.err('unterminated array assignment');
            if (s[i] === ')') {
              i++;
              break;
            }
            const r = this.readWord(i);
            if (r.end <= i) this.err('bad array element');
            for (const p of r.word.parts) if (p.asts) asts.push(...p.asts);
            i = r.end;
          }
          parts.push({ k: 'var', name: null, complex: true, raw: '(array)', asts, q: 0 });
          continue;
        }
        break;
      }
      if (c === '\\') {
        if (i + 1 >= n) {
          pushLit('\\', 1);
          i++;
          continue;
        }
        if (s[i + 1] === '\n') {
          i += 2; // line continuation
          continue;
        }
        pushLit(s[i + 1], 1);
        i += 2;
        continue;
      }
      if (c === "'") {
        const e = s.indexOf("'", i + 1);
        if (e < 0) {
          this.i = i;
          this.err('unterminated single quote');
        }
        pushLit(s.slice(i + 1, e), 1);
        i = e + 1;
        continue;
      }
      if (c === '"') {
        i = this.readDouble(i + 1, parts);
        continue;
      }
      if (c === '$') {
        if (s[i + 1] === "'") {
          const r = this.readAnsiC(i + 2);
          pushLit(r.text, 1);
          i = r.end;
          continue;
        }
        if (s[i + 1] === '"') {
          i = this.readDouble(i + 2, parts);
          continue;
        }
        const e = this.readDollar(i, parts, 0);
        if (e >= 0) {
          i = e;
          continue;
        }
        pushLit('$', 0);
        i++;
        continue;
      }
      if (c === '`') {
        i = this.readBacktick(i, parts, 0);
        continue;
      }
      let j = i + 1;
      while (j < n && !STOP.has(s[j])) j++;
      pushLit(s.slice(i, j), 0);
      i = j;
    }
    return { word: finishWord(parts, s.slice(i0, i)), end: i };
  }

  /** Read the inside of a double-quoted string; i is just after the opening quote. Returns the index after the closing quote. */
  readDouble(i, parts) {
    const s = this.s;
    const n = this.n;
    const addLit = (t) => {
      let l = parts[parts.length - 1];
      if (!(l && l.k === 'lit' && l.q === 2)) {
        l = { k: 'lit', v: '', q: 2 };
        parts.push(l);
      }
      l.v += t;
    };
    addLit(''); // makes "" a real (empty) word
    while (i < n) {
      const c = s[i];
      if (c === '"') return i + 1;
      if (c === '\\') {
        const d = s[i + 1];
        if (d === undefined) {
          addLit('\\');
          i++;
        } else if (d === '\n') {
          i += 2;
        } else if (d === '$' || d === '`' || d === '"' || d === '\\') {
          addLit(d);
          i += 2;
        } else {
          addLit('\\' + d);
          i += 2;
        }
        continue;
      }
      if (c === '$') {
        const e = this.readDollar(i, parts, 2);
        if (e >= 0) {
          i = e;
          continue;
        }
        addLit('$');
        i++;
        continue;
      }
      if (c === '`') {
        i = this.readBacktick(i, parts, 2);
        continue;
      }
      let j = i + 1;
      while (j < n && s[j] !== '"' && s[j] !== '\\' && s[j] !== '$' && s[j] !== '`') j++;
      addLit(s.slice(i, j));
      i = j;
    }
    this.err('unterminated double quote');
    return n;
  }

  /** $(...), $((...)), ${...}, $name, $1 and friends. Returns the new index, or -1 if "$" is just a dollar sign. */
  readDollar(i, parts, q) {
    const s = this.s;
    const n = this.n;
    const c = s[i + 1];
    if (c === '(') {
      if (s[i + 2] === '(') {
        const e = this.findArithEnd(i + 3);
        if (e >= 0) {
          parts.push({ k: 'sub', kind: 'arith', asts: this.scanExpansions(s.slice(i + 3, e - 2)), expr: s.slice(i + 3, e - 2), q });
          return e;
        }
      }
      const r = this.parseSubAt(i + 2);
      parts.push({ k: 'sub', kind: 'cmd', asts: [r.ast], q });
      return r.end;
    }
    if (c === '{') {
      const e = this.findBraceEnd(i + 2);
      const inner = s.slice(i + 2, e);
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(inner)) parts.push({ k: 'var', name: inner, q });
      else parts.push({ k: 'var', name: null, complex: true, raw: inner, asts: this.scanExpansions(inner), q });
      return e + 1;
    }
    if (isNameStart(c)) {
      let j = i + 2;
      while (j < n && isNameChar(s[j])) j++;
      parts.push({ k: 'var', name: s.slice(i + 1, j), q });
      return j;
    }
    if (c !== undefined && '0123456789!?$#@*-'.includes(c)) {
      parts.push({ k: 'var', name: c, special: true, q });
      return i + 2;
    }
    return -1;
  }

  /** Backtick command substitution; i is at the opening backtick. */
  readBacktick(i, parts, q) {
    const s = this.s;
    const n = this.n;
    let j = i + 1;
    let buf = '';
    while (j < n && s[j] !== '`') {
      if (s[j] === '\\' && j + 1 < n) {
        const d = s[j + 1];
        if (d === '`' || d === '\\' || d === '$' || (q === 2 && d === '"')) buf += d;
        else buf += '\\' + d;
        j += 2;
      } else {
        buf += s[j];
        j++;
      }
    }
    if (j >= n) this.err('unterminated backtick');
    parts.push({ k: 'sub', kind: 'cmd', asts: [this.parseNested(buf)], q });
    return j + 1;
  }

  /** $'...' ANSI-C string; i is just after the opening quote. */
  readAnsiC(i) {
    const s = this.s;
    const n = this.n;
    let out = '';
    while (i < n) {
      const c = s[i];
      if (c === "'") return { text: out, end: i + 1 };
      if (c !== '\\') {
        out += c;
        i++;
        continue;
      }
      const d = s[i + 1];
      i += 2;
      switch (d) {
        case 'n': out += '\n'; break;
        case 't': out += '\t'; break;
        case 'r': out += '\r'; break;
        case 'a': out += '\x07'; break;
        case 'b': out += '\b'; break;
        case 'e':
        case 'E': out += '\x1b'; break;
        case 'f': out += '\f'; break;
        case 'v': out += '\v'; break;
        case '\\': out += '\\'; break;
        case "'": out += "'"; break;
        case '"': out += '"'; break;
        case '?': out += '?'; break;
        case 'x':
        case 'u':
        case 'U': {
          const max = d === 'x' ? 2 : d === 'u' ? 4 : 8;
          let k = i;
          while (k < n && k - i < max && /[0-9a-fA-F]/.test(s[k])) k++;
          if (k === i) out += '\\' + d;
          else out += String.fromCodePoint(Math.min(parseInt(s.slice(i, k), 16), 0x10ffff));
          i = k;
          break;
        }
        case 'c':
          if (i < n) {
            out += String.fromCharCode(s.charCodeAt(i) & 31);
            i++;
          }
          break;
        default:
          if (d !== undefined && d >= '0' && d <= '7') {
            let k = i - 1;
            const st = k;
            while (k < n && k - st < 3 && s[k] >= '0' && s[k] <= '7') k++;
            out += String.fromCharCode(parseInt(s.slice(st, k), 8) & 255);
            i = k;
          } else if (d === undefined) {
            out += '\\';
          } else {
            out += '\\' + d;
          }
      }
    }
    this.err('unterminated $\'...\' string');
    return { text: out, end: n };
  }

  /** Index after the "))" that closes an arithmetic expression, or -1. i is just after "((". */
  findArithEnd(i) {
    const s = this.s;
    let depth = 0;
    for (let j = i; j < this.n; j++) {
      const c = s[j];
      if (c === '\\') {
        j++;
        continue;
      }
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) return s[j + 1] === ')' ? j + 2 : -1;
        depth--;
      }
    }
    return -1;
  }

  /** Index of the "}" that closes a ${...}; i is just after "${". */
  findBraceEnd(i) {
    const s = this.s;
    const n = this.n;
    let depth = 1;
    for (let j = i; j < n; j++) {
      const c = s[j];
      if (c === '\\') {
        j++;
      } else if (c === "'") {
        const e = s.indexOf("'", j + 1);
        if (e < 0) break;
        j = e;
      } else if (c === '"') {
        j++;
        while (j < n && s[j] !== '"') {
          if (s[j] === '\\') j++;
          j++;
        }
      } else if (c === '{') {
        depth++;
      } else if (c === '}') {
        depth--;
        if (depth === 0) return j;
      }
    }
    this.i = i;
    this.err('unterminated ${');
    return n;
  }

  /** Parse a command list that starts at index i (just after "$(" or "<(") up to its closing ")". */
  parseSubAt(i) {
    const sh = this.shared;
    if (++sh.subs > MAX_SUBS) this.err('too many substitutions');
    if (++sh.depth > MAX_DEPTH) this.err('substitutions nested too deeply');
    const save = { i: this.i, pk: this._pk, pending: this.pending };
    this.i = i;
    this._pk = null;
    this.pending = [];
    const body = this.parseSeq(new Set([')']));
    const t = this.next();
    if (!(t.type === 'op' && t.v === ')')) this.err('unterminated command substitution');
    const end = this.i;
    this.i = save.i;
    this._pk = save.pk;
    this.pending = save.pending;
    sh.depth--;
    return { ast: body, end };
  }

  /** Parse a separate text (a backtick body) with this parser's limits. */
  parseNested(text) {
    const sh = this.shared;
    if (++sh.subs > MAX_SUBS) this.err('too many substitutions');
    if (++sh.depth > MAX_DEPTH) this.err('substitutions nested too deeply');
    const ast = new Parser(text, sh).parseProgram();
    sh.depth--;
    return ast;
  }

  /** Find the $(...) and `...` inside plain text (here-doc bodies, ${...}, $((...))) and return their ASTs. */
  scanExpansions(text) {
    // each nested $(( ... )) level rescans the rest of the text (quadratic): a real command never nests more than a few levels
    const sh = this.shared;
    sh.exp = (sh.exp || 0) + 1;
    try {
      if (sh.exp > 64) this.err('expansions are nested too deeply');
      return this.scanExpansions0(text);
    } finally {
      sh.exp--;
    }
  }

  scanExpansions0(text) {
    const out = [];
    if (!text.includes('$(') && !text.includes('`')) return out;
    const p = new Parser(text, this.shared);
    const t = text;
    let j = 0;
    while (j < t.length) {
      const c = t[j];
      if (c === '\\') {
        j += 2;
        continue;
      }
      if (c === '$' && t[j + 1] === '(') {
        if (t[j + 2] === '(') {
          const e = p.findArithEnd(j + 3);
          if (e >= 0) {
            out.push(...p.scanExpansions(t.slice(j + 3, e - 2)));
            j = e;
            continue;
          }
        }
        const r = p.parseSubAt(j + 2);
        out.push(r.ast);
        j = r.end;
        continue;
      }
      if (c === '`') {
        let k = j + 1;
        let buf = '';
        while (k < t.length && t[k] !== '`') {
          if (t[k] === '\\' && k + 1 < t.length && (t[k + 1] === '`' || t[k + 1] === '\\' || t[k + 1] === '$')) {
            buf += t[k + 1];
            k += 2;
          } else {
            buf += t[k];
            k++;
          }
        }
        if (k >= t.length) this.err('unterminated backtick');
        out.push(this.parseNested(buf));
        j = k + 1;
        continue;
      }
      j++;
    }
    return out;
  }

  // ---------------------------------------------------------------- here-docs

  /** Called right after a newline was consumed: read the bodies of the here-docs waiting for it. */
  readHeredocBodies() {
    const s = this.s;
    for (const h of this.pending) {
      const lines = [];
      while (this.i < this.n) {
        const e = s.indexOf('\n', this.i);
        const line = e < 0 ? s.slice(this.i) : s.slice(this.i, e);
        this.i = e < 0 ? this.n : e + 1;
        const cmp = h.strip ? line.replace(/^\t+/, '') : line;
        if (cmp === h.delim) {
          h.closed = true;
          break;
        }
        lines.push(line);
      }
      h.body = lines.join('\n');
      if (!h.quoted) h.asts = this.scanExpansions(h.body);
    }
    this.pending = [];
    this._pk = null;
  }

  // ---------------------------------------------------------------- grammar

  parseProgram() {
    const seq = this.parseSeq(null);
    const t = this.peek();
    if (t.type !== 'eof') this.err(`unexpected ${describe(t)}`);
    return seq;
  }

  isStop(t, stops) {
    if (!stops) return false;
    if (t.type === 'op') return stops.has(t.v);
    if (t.type === 'word') return t.word.plain && stops.has(t.word.value);
    return false;
  }

  parseSeq(stops) {
    const items = [];
    for (;;) {
      const sh = this.shared;
      if ((++sh.ticks & 127) === 0 && sh.deadline && Date.now() > sh.deadline) this.err('ran out of time while parsing');
      this.skipNl();
      const t = this.peek();
      if (t.type === 'eof') break;
      if (this.isStop(t, stops)) break;
      if (t.type === 'op' && t.v !== '(') this.err(`unexpected ${describe(t)}`);
      const node = this.parseAndOr();
      let bg = false;
      const sep = this.peek();
      if (sep.type === 'op' && sep.v === ';') this.next();
      else if (sep.type === 'op' && sep.v === '&') {
        this.next();
        bg = true;
      } else if (!(sep.type === 'nl' || sep.type === 'eof' || this.isStop(sep, stops))) {
        this.err(`unexpected ${describe(sep)}`);
      }
      items.push({ node, bg });
    }
    return { t: 'seq', items };
  }

  parseAndOr() {
    const first = this.parsePipeline();
    const items = [first];
    const ops = [];
    for (;;) {
      const t = this.peek();
      if (t.type === 'op' && (t.v === '&&' || t.v === '||')) {
        this.next();
        this.skipNl();
        items.push(this.parsePipeline());
        ops.push(t.v);
      } else break;
    }
    return items.length === 1 ? first : { t: 'andor', items, ops };
  }

  parsePipeline() {
    let neg = false;
    for (;;) {
      const t = this.peek();
      if (t.type === 'word' && t.word.plain && t.word.value === '!') {
        this.next();
        neg = !neg;
      } else if (t.type === 'word' && t.word.plain && t.word.value === 'time') {
        this.next();
        const o = this.peek();
        if (o.type === 'word' && o.word.plain && o.word.value === '-p') this.next();
      } else break;
    }
    const stages = [this.parseCommand()];
    for (;;) {
      const t = this.peek();
      if (t.type === 'op' && (t.v === '|' || t.v === '|&')) {
        this.next();
        this.skipNl();
        stages.push(this.parseCommand());
      } else break;
    }
    return stages.length === 1 && !neg ? stages[0] : { t: 'pipe', stages, neg };
  }

  isKw(t, kw) {
    return t.type === 'word' && t.word.plain && t.word.value === kw;
  }

  expectKw(kw) {
    const t = this.peek();
    if (!this.isKw(t, kw)) this.err(`expected "${kw}" but found ${describe(t)}`);
    this.next();
  }

  withRedirs(node) {
    node.redirs = [];
    for (;;) {
      const t = this.peek();
      if (t.type !== 'redir') break;
      this.next();
      node.redirs.push(this.finishRedir(t));
    }
    return node;
  }

  parseCommand() {
    const t = this.peek();
    if (t.type === 'op' && t.v === '(') {
      if (this.s[t.end] === '(') {
        const e = this.findArithEnd(t.end + 1);
        if (e >= 0) {
          const asts = this.scanExpansions(this.s.slice(t.end + 1, e - 2));
          this.i = e;
          this._pk = null;
          return this.withRedirs({ t: 'arith', asts, expr: this.s.slice(t.end + 1, e - 2) });
        }
      }
      this.next();
      const body = this.parseSeq(new Set([')']));
      const c = this.next();
      if (!(c.type === 'op' && c.v === ')')) this.err('unterminated subshell');
      return this.withRedirs({ t: 'subshell', body });
    }
    if (t.type === 'word' && t.word.plain) {
      switch (t.word.value) {
        case '{': {
          this.next();
          const body = this.parseSeq(new Set(['}']));
          this.expectKw('}');
          return this.withRedirs({ t: 'group', body });
        }
        case 'if':
          return this.withRedirs(this.parseIf());
        case 'while':
        case 'until': {
          this.next();
          const cond = this.parseSeq(new Set(['do']));
          this.expectKw('do');
          const body = this.parseSeq(new Set(['done']));
          this.expectKw('done');
          return this.withRedirs({ t: 'loop', cond, body });
        }
        case 'for':
        case 'select':
          return this.withRedirs(this.parseFor());
        case 'case':
          return this.withRedirs(this.parseCase());
        case 'function':
          return this.parseFunction();
        case '[[':
          return this.withRedirs(this.parseCondExpr());
        case 'coproc': {
          this.next();
          const w = this.peek();
          if (w.type === 'word' && /^[A-Za-z_]\w*$/.test(w.word.raw)) {
            let k = w.end;
            while (this.s[k] === ' ' || this.s[k] === '\t') k++;
            if (this.s[k] === '{') this.next();
          }
          return this.parseCommand();
        }
        default:
          break;
      }
    }
    if (t.type === 'word') {
      // NAME ( ) { ... }  function definition
      const i0 = this.i;
      this.next();
      const a = this.peek();
      if (a.type === 'op' && a.v === '(') {
        this.next();
        const b = this.peek();
        if (b.type === 'op' && b.v === ')') {
          this.next();
          this.skipNl();
          const body = this.parseCommand();
          return { t: 'func', name: t.word.value || t.word.raw, body };
        }
      }
      this.i = i0;
      this._pk = null;
    }
    return this.parseSimple();
  }

  parseIf() {
    this.next();
    const branches = [];
    let els = null;
    let cond = this.parseSeq(new Set(['then']));
    this.expectKw('then');
    let body = this.parseSeq(new Set(['elif', 'else', 'fi']));
    branches.push({ cond, body });
    for (;;) {
      const t = this.peek();
      if (this.isKw(t, 'elif')) {
        this.next();
        cond = this.parseSeq(new Set(['then']));
        this.expectKw('then');
        body = this.parseSeq(new Set(['elif', 'else', 'fi']));
        branches.push({ cond, body });
        continue;
      }
      if (this.isKw(t, 'else')) {
        this.next();
        els = this.parseSeq(new Set(['fi']));
      }
      break;
    }
    this.expectKw('fi');
    return { t: 'if', branches, else: els };
  }

  parseFor() {
    this.next();
    const words = [];
    let name = null;
    let asts = [];
    const t = this.peek();
    if (t.type === 'op' && t.v === '(' && this.s[t.end] === '(') {
      const e = this.findArithEnd(t.end + 1);
      if (e < 0) this.err('bad arithmetic for');
      asts = this.scanExpansions(this.s.slice(t.end + 1, e - 2));
      this.i = e;
      this._pk = null;
    } else {
      const nt = this.next();
      if (nt.type !== 'word') this.err('expected a loop variable');
      name = nt.word.value;
      this.skipNl();
      if (this.isKw(this.peek(), 'in')) {
        this.next();
        for (;;) {
          const w = this.peek();
          if (w.type !== 'word') break;
          this.next();
          words.push(w.word);
        }
      }
    }
    const sep = this.peek();
    if (sep.type === 'op' && sep.v === ';') this.next();
    this.skipNl();
    this.expectKw('do');
    const body = this.parseSeq(new Set(['done']));
    this.expectKw('done');
    return { t: 'for', name, words, body, asts };
  }

  parseCase() {
    this.next();
    const wt = this.next();
    if (wt.type !== 'word') this.err('expected a word after case');
    this.skipNl();
    this.expectKw('in');
    const clauses = [];
    for (;;) {
      this.skipNl();
      const t = this.peek();
      if (this.isKw(t, 'esac')) break;
      if (t.type === 'eof') this.err('unterminated case');
      if (t.type === 'op' && t.v === '(') this.next();
      const patterns = [];
      for (;;) {
        const p = this.next();
        if (p.type !== 'word') this.err('bad case pattern');
        patterns.push(p.word);
        const q = this.next();
        if (q.type === 'op' && q.v === '|') continue;
        if (q.type === 'op' && q.v === ')') break;
        this.err('bad case pattern list');
      }
      const body = this.parseSeq(new Set(['esac', ';;', ';&', ';;&']));
      const e = this.peek();
      if (e.type === 'op' && (e.v === ';;' || e.v === ';&' || e.v === ';;&')) this.next();
      clauses.push({ patterns, body });
    }
    this.expectKw('esac');
    return { t: 'case', word: wt.word, clauses };
  }

  parseFunction() {
    this.next();
    const nt = this.next();
    if (nt.type !== 'word') this.err('expected a function name');
    const t = this.peek();
    if (t.type === 'op' && t.v === '(') {
      this.next();
      const c = this.next();
      if (!(c.type === 'op' && c.v === ')')) this.err('bad function definition');
    }
    this.skipNl();
    const body = this.parseCommand();
    return { t: 'func', name: nt.word.value || nt.word.raw, body };
  }

  /** [[ ... ]]: only the words matter (for the substitutions in them). */
  parseCondExpr() {
    this.next();
    const words = [];
    for (;;) {
      const t = this.next();
      if (t.type === 'eof') this.err('unterminated [[');
      if (t.type === 'word') {
        if (t.word.plain && t.word.value === ']]') break;
        words.push(t.word);
      } else if (t.type === 'redir') {
        // "<" and ">" are string comparisons inside [[ ]]
        const w = this.peek();
        if (w.type === 'word') {
          this.next();
          words.push(w.word);
        }
      }
    }
    return { t: 'cond', words };
  }

  parseSimple() {
    const node = { t: 'simple', assigns: [], words: [], redirs: [] };
    for (;;) {
      const t = this.peek();
      if (t.type === 'redir') {
        this.next();
        node.redirs.push(this.finishRedir(t));
        continue;
      }
      if (t.type === 'word') {
        this.next();
        if (node.words.length === 0 && isAssignment(t.word)) node.assigns.push(splitAssignment(t.word));
        else node.words.push(t.word);
        continue;
      }
      break;
    }
    if (node.words.length === 0 && node.assigns.length === 0 && node.redirs.length === 0) {
      this.err(`expected a command but found ${describe(this.peek())}`);
    }
    return node;
  }

  finishRedir(t) {
    if (!REDIR_OPS.has(t.op)) this.err('unknown redirection');
    const w = this.next();
    if (w.type !== 'word') this.err(`expected a word after ${t.op}`);
    const r = { op: t.op, fd: t.fd, target: w.word };
    if (t.op === '<<' || t.op === '<<-') {
      const h = {
        delim: w.word.static ? w.word.value : w.word.raw,
        quoted: !w.word.plain,
        strip: t.op === '<<-',
        body: '',
        asts: [],
        closed: false,
      };
      this.pending.push(h);
      r.heredoc = h;
    }
    return r;
  }
}

function isAssignment(word) {
  const p = word.parts[0];
  return !!p && p.k === 'lit' && p.q === 0 && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(p.v);
}

function splitAssignment(word) {
  const p0 = word.parts[0];
  const m = /^([A-Za-z_][A-Za-z0-9_]*)(\+?)=/.exec(p0.v);
  const rest = p0.v.slice(m[0].length);
  const parts = [];
  if (rest !== '') parts.push({ k: 'lit', v: rest, q: 0 });
  for (let k = 1; k < word.parts.length; k++) parts.push(word.parts[k]);
  return { name: m[1], append: m[2] === '+', value: finishWord(parts, word.raw.slice(m[0].length)) };
}

function describe(t) {
  if (t.type === 'word') return `word "${t.word.raw}"`;
  if (t.type === 'op') return `"${t.v}"`;
  if (t.type === 'redir') return `"${t.op}"`;
  if (t.type === 'nl') return 'newline';
  return 'end of input';
}
