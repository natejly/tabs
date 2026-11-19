import {
  FALLBACK_CHARS, MAX_DEPTH, MAX_EXPR_DEPTH, MAX_NODES, MAX_SPEC, MAX_STATEMENTS, MAX_STRING, MAX_WARNINGS,
} from './limits.js'
import { COMPONENTS } from './registry.js'
import { evalExpr, FUNCTIONS, makeEnv, TooHeavy } from './evaluate.js'
import { isEl, type BuiParse, type BuiWarning, type ElNode, type Expr, type ParseOpts } from './types.js'

// Line-oriented, streaming-tolerant parser for the BUI subset of OpenUI Lang 1.0 (see types.ts for the tree).
// Pass 1 lexes and parses each statement into a raw tree (components are `Comp` with at:false, refs are `Ref`);
// pass 2 (`bld`) walks from `root`, inlines refs, validates against the registry and enforces limits.

type R = { k: string; [x: string]: any } // raw, loosely typed pass-1 tree
type Tok = { t: 'num' | 'str' | 'id' | 'state' | 'at' | 'p' | 'eof'; v: any; nl: boolean; line: number; open?: boolean }
type Warn = (code: string, message: string, line?: number) => void

const NULL: Expr = { k: 'Null' }
const PREC: Record<string, number> = { '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6 }
/** Built-in actions: [min, max] args. */
const ACTIONS: Record<string, [number, number]> = { ToAssistant: [1, 2], OpenUrl: [1, 1], Set: [2, 2], Reset: [1, 99] }
const DISALLOWED = new Set(['Query', 'Mutation', 'Run'])
const RESERVED = new Set(['data', 'true', 'false', 'null'])
const OPS2 = ['&&', '||', '==', '!=', '<=', '>=']
const OPS1 = '+-*/%<>=!?:.,()[]{}'
const has = (o: object, k: string) => Object.hasOwn(o, k)

function lev(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}
function suggest(n: string, names: Iterable<string>): string {
  let best = '', bd = 3
  for (const c of names) { const d = lev(n.toLowerCase(), c.toLowerCase()); if (d < bd) { bd = d; best = c } }
  return best ? ` (did you mean ${best}?)` : ''
}

function lex(src: string, warn: Warn): Tok[] {
  const toks: Tok[] = []
  const n = src.length
  const W = /[A-Za-z_]\w*/y, N = /\d+\.?\d*(?:[eE][+-]?\d+)?/y
  let i = 0, line = 1, nl = true, clipped = false
  const push = (t: Tok['t'], v: any, open?: boolean) => { toks.push({ t, v, nl, line, open }); nl = false }
  while (i < n) {
    const c = src[i]
    if (c === '\n') { line++; nl = true; i++; continue }
    if (c <= ' ') { i++; continue }
    if ((c === '/' && src[i + 1] === '/') || src.startsWith('```', i)) { while (i < n && src[i] !== '\n') i++; continue }
    if (c >= '0' && c <= '9') { N.lastIndex = i; const m = N.exec(src)![0]; push('num', Number(m)); i += m.length; continue }
    if (c === '"' || c === "'") {
      let j = i + 1, s = '', open = false
      for (;;) {
        if (j >= n) { open = true; break }
        const d = src[j]
        if (d === c) { j++; break }
        if (d === '\n') { warn('syntax', 'unterminated string', line); break }
        if (d === '\\') {
          if (j + 1 >= n) { open = true; j = n; break }
          const e = src[j + 1]
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e
          j += 2
          continue
        }
        s += d; j++
      }
      if (s.length > MAX_STRING) { s = s.slice(0, MAX_STRING); if (!clipped) { clipped = true; warn('limit', `string longer than ${MAX_STRING} chars was cut`, line) } }
      push('str', s, open); i = j; continue
    }
    if (c === '$' || c === '@') {
      W.lastIndex = i + 1
      const m = W.exec(src)
      if (m) { push(c === '$' ? 'state' : 'at', m[0]); i += 1 + m[0].length; continue }
    } else {
      W.lastIndex = i
      const m = W.exec(src)
      if (m) { push('id', m[0]); i += m[0].length; continue }
      const two = src.slice(i, i + 2)
      if (OPS2.includes(two)) { push('p', two); i += 2; continue }
      if (OPS1.includes(c)) { push('p', c); i++; continue }
    }
    warn('syntax', `unexpected character ${JSON.stringify(c)}`, line)
    i++
  }
  return toks
}

/** Parses one statement's expression (tokens end with an eof token). `open`: ran into the end while something was unclosed. */
function parseStmt(toks: Tok[], from: number, warn: Warn): { raw: R; open: boolean } {
  let p = from, open = false
  const cur = () => toks[p]
  const end = () => cur().t === 'eof'
  const isP = (v: string) => cur().t === 'p' && cur().v === v
  const closer = () => cur().t === 'p' && (cur().v === ')' || cur().v === ']' || cur().v === '}')
  const adv = () => { const t = toks[p]; if (t.t !== 'eof') p++; return t }
  const tooDeep = (d: number) => {
    if (d <= MAX_EXPR_DEPTH) return false
    warn('limit', 'expression nested too deeply', cur().line)
    while (!end()) adv()
    return true
  }
  /** Items up to `close`; returns whether it was closed. */
  const list = (close: string, one: () => void): boolean => {
    while (!end() && !closer()) {
      one()
      if (isP(',')) adv()
      else if (!end() && !closer()) { warn('syntax', 'unexpected token', cur().line); adv() }
    }
    if (isP(close)) { adv(); return true }
    if (end()) open = true
    return false
  }
  const expr = (min = 0, d = 0): R => {
    let left = postfix(d)
    for (;;) {
      const t = cur()
      if (t.t !== 'p') return left
      const pr = PREC[t.v]
      if (t.v === '?' && min === 0) {
        adv()
        const then = expr(0, d + 1)
        if (isP(':')) adv()
        else if (end()) open = true
        left = { k: 'Ternary', cond: left, then, else: expr(0, d + 1) }
      } else if (pr > min) {
        adv()
        left = { k: 'BinOp', op: t.v, left, right: expr(pr, d + 1) }
      } else return left
    }
  }
  const postfix = (d: number): R => {
    if (tooDeep(d)) return NULL
    const t = cur()
    if (t.t === 'p' && (t.v === '!' || t.v === '-')) { adv(); return { k: 'UnaryOp', op: t.v, operand: postfix(d + 1) } }
    let e = primary(d)
    for (;;) {
      if (isP('.')) {
        adv()
        const f = cur()
        if (f.t === 'id' || f.t === 'num' || f.t === 'state' || f.t === 'str') { adv(); e = { k: 'Member', obj: e, field: String(f.v) } }
        else { if (end()) open = true; else warn('syntax', 'expected a field name after "."', f.line); return e }
      } else if (isP('[')) {
        adv()
        const index = expr(0, d + 1)
        if (isP(']')) adv()
        else if (end()) open = true
        e = { k: 'Index', obj: e, index }
      } else return e
    }
  }
  const primary = (d: number): R => {
    const t = cur()
    switch (t.t) {
      case 'num': adv(); return { k: 'Num', v: t.v }
      case 'str': adv(); if (t.open) open = true; return { k: 'Str', v: t.v }
      case 'state': adv(); return { k: 'StateRef', n: t.v }
      case 'at': case 'id': {
        adv()
        if (isP('(')) {
          adv()
          const args: R[] = []
          const closed = list(')', () => { const s = p; const e = expr(0, d + 1); if (p > s) args.push(e) })
          return { k: 'Comp', name: t.v, args, at: t.t === 'at', partial: !closed }
        }
        if (t.t === 'at') { warn('syntax', `@${t.v} needs "(...)"`, t.line); return NULL }
        if (t.v === 'true' || t.v === 'false') return { k: 'Bool', v: t.v === 'true' }
        if (t.v === 'null') return NULL
        if (t.v === 'data') return { k: 'Data' }
        return { k: 'Ref', n: t.v }
      }
      case 'eof': open = true; return NULL
      case 'p':
        if (t.v === '(') {
          adv()
          const e = expr(0, d + 1)
          if (isP(')')) adv(); else if (end()) open = true
          return e
        }
        if (t.v === '[') {
          adv()
          const els: R[] = []
          list(']', () => { const s = p; const e = expr(0, d + 1); if (p > s) els.push(e) })
          return { k: 'Arr', els }
        }
        if (t.v === '{') {
          adv()
          const entries: [string, R][] = []
          list('}', () => {
            const kt = cur()
            if (kt.t !== 'id' && kt.t !== 'str' && kt.t !== 'num' && kt.t !== 'state') return
            adv()
            if (isP(':')) adv()
            else if (end()) open = true
            else warn('syntax', 'expected ":" after object key', kt.line)
            entries.push([String(kt.v), expr(0, d + 1)])
          })
          return { k: 'Obj', entries }
        }
        if (closer() || t.v === ',' || t.v === ':') return NULL
      // fallthrough
      default: warn('syntax', 'unexpected token', t.line); adv(); return NULL
    }
  }
  const raw = expr()
  if (!end()) warn('syntax', 'unexpected tokens after expression', cur().line)
  return { raw, open }
}

/** Static value of a raw literal tree (state defaults), or undefined when it is not a literal. */
function fold(r: R): unknown {
  switch (r.k) {
    case 'Str': case 'Num': case 'Bool': return r.v
    case 'Null': return null
    case 'UnaryOp': { const v = r.op === '-' && r.operand.k === 'Num' ? -r.operand.v : undefined; return v }
    case 'Arr': { const a = r.els.map(fold); return a.includes(undefined) ? undefined : a }
    case 'Obj': { const e = r.entries.map(([k, v]: [string, R]) => [k, fold(v)]); return e.some((x: any[]) => x[1] === undefined) ? undefined : Object.fromEntries(e) }
    default: return undefined
  }
}

export function parseBui(src: string, opts: ParseOpts = {}): BuiParse {
  const registry = opts.registry ?? COMPONENTS
  const fns = new Set(opts.fns ?? Object.keys(FUNCTIONS))
  const complete = !!opts.complete
  const warnings: BuiWarning[] = []
  const warn: Warn = (code, message, line) => { if (warnings.length < MAX_WARNINGS) warnings.push(line === undefined ? { code, message } : { code, message, line }) }
  if (src.length > MAX_SPEC) { warn('limit', `spec longer than ${MAX_SPEC} chars was cut`); src = src.slice(0, MAX_SPEC) }

  // split into statements: a token first on its line starts a new one unless brackets are open (and it is not "name =")
  const all = lex(src, warn)
  const groups: Tok[][] = []
  let g: Tok[] = [], depth = 0
  all.forEach((t, i) => {
    if (g.length && t.nl) {
      const assign = (t.t === 'id' || t.t === 'state') && all[i + 1]?.t === 'p' && all[i + 1].v === '='
      if (depth <= 0 || assign) { groups.push(g); g = []; depth = 0 }
    }
    g.push(t)
    if (t.t === 'p') depth += '([{'.includes(t.v) && t.v.length === 1 ? 1 : ')]}'.includes(t.v) && t.v.length === 1 ? -1 : 0
  })
  if (g.length) groups.push(g)

  type Stmt = { raw: R; line: number }
  const defs = new Map<string, Stmt>()
  const stateMap = new Map<string, unknown>()
  let nstmt = 0, incomplete = false
  groups.forEach((toks, gi) => {
    const last = gi === groups.length - 1
    const [a, b] = toks
    toks.push({ t: 'eof', v: '', nl: false, line: toks[toks.length - 1].line })
    if (!((a.t === 'id' || a.t === 'state') && b?.t === 'p' && b.v === '=')) {
      if (complete || !last) warn('syntax', 'expected "name = expression"', a.line)
      return
    }
    if (nstmt >= MAX_STATEMENTS) { if (nstmt++ === MAX_STATEMENTS) warn('limit', `more than ${MAX_STATEMENTS} statements; the rest were dropped`, a.line); return }
    nstmt++
    const { raw, open } = parseStmt(toks, 2, warn)
    if (open) { if (last) incomplete = true; if (!last || complete) warn('unclosed', `"${a.v}" is not closed`, a.line) }
    if (a.t === 'state') {
      if (open && !complete) return
      const v = fold(raw)
      if (v === undefined) warn('bad-state', `$${a.v} default must be a literal`, a.line)
      stateMap.set(a.v, v === undefined ? null : v)
    } else if (RESERVED.has(a.v)) warn('reserved', `"${a.v}" is reserved`, a.line)
    else {
      if (defs.has(a.v)) warn('duplicate', `"${a.v}" is defined twice; the last wins`, a.line)
      defs.set(a.v, { raw, line: a.line })
    }
  })

  // pass 2: inline refs from root, validate, enforce limits
  let nodes = 0, maxD = 0, line = 0, limited = false
  const stack = new Set<string>()
  const memo = new Map<string, { x: Expr; size: number; h: number }>()
  const unresolved = new Set<string>()
  const scope = new Set<string>() // @Each loop variables currently in scope
  const used = new Set<string>()
  const limit = (m: string) => warn('limit', m, line)
  const tick = () => {
    if (nodes < MAX_NODES) { nodes++; return true }
    if (!limited) { limited = true; limit(`more than ${MAX_NODES} nodes; the rest was dropped`) }
    return false
  }
  const def = (x: Expr | undefined): x is Expr => x !== undefined

  function ref(n: string, d: number): Expr | undefined {
    if (scope.has(n)) return tick() ? { k: 'Ref', n } : undefined
    const s = defs.get(n)
    if (!s) { unresolved.add(n); return tick() ? { k: 'Ref', n } : undefined }
    if (stack.has(n)) { warn('cycle', `"${n}" refers to itself`, s.line); return undefined }
    const m = memo.get(n)
    if (m) {
      if (nodes + m.size > MAX_NODES || d + m.h > MAX_DEPTH) { limit(`"${n}" is too big or too deep to reuse here`); return undefined }
      nodes += m.size; maxD = Math.max(maxD, d + m.h)
      return m.x
    }
    const outer = { line, maxD, start: nodes }
    stack.add(n); line = s.line; maxD = d
    const x = bld(s.raw, d, n)
    stack.delete(n)
    if (x) memo.set(n, { x, size: nodes - outer.start, h: maxD - d })
    maxD = Math.max(outer.maxD, maxD); line = outer.line
    return x
  }

  function bld(r: R, d: number, key?: string): Expr | undefined {
    const nn = (e: R) => bld(e, d) ?? NULL
    switch (r.k) {
      case 'Str': case 'Num': case 'Bool': case 'Null': case 'Data': return r as Expr
      case 'StateRef': used.add(r.n); return r as Expr
      case 'Ref': return ref(r.n, d)
      // A container holding a statement ref is a node: otherwise `a = [b, b]`, `b = [c, c]`... shares a DAG that expands to 2^n values.
      case 'Arr': if (r.els.some((e: R) => e.k === 'Ref') && !tick()) return undefined; return { k: 'Arr', els: r.els.map((e: R) => bld(e, d)).filter(def) }
      case 'Obj': if (r.entries.some(([, v]: [string, R]) => v.k === 'Ref') && !tick()) return undefined; return { k: 'Obj', entries: r.entries.map(([k, v]: [string, R]) => [k, nn(v)]) }
      case 'Comp': return r.at ? fn(r, d) : r.name === 'Action' ? action(r, d) : el(r, d, key)
    }
    if (!tick()) return undefined
    switch (r.k) {
      case 'BinOp': return { k: 'BinOp', op: r.op, left: nn(r.left), right: nn(r.right) }
      case 'UnaryOp': return { k: 'UnaryOp', op: r.op, operand: nn(r.operand) }
      case 'Ternary': return { k: 'Ternary', cond: nn(r.cond), then: nn(r.then), else: nn(r.else) }
      case 'Member': return { k: 'Member', obj: nn(r.obj), field: r.field }
      default: return { k: 'Index', obj: nn(r.obj), index: nn(r.index) }
    }
  }

  function fn(r: R, d: number): Expr | undefined {
    const name: string = r.name
    if (DISALLOWED.has(name)) { warn('disallowed', `@${name} is not supported`, line); return undefined }
    const ar = has(ACTIONS, name) ? ACTIONS[name] : undefined
    if (!ar && !fns.has(name)) { warn('unknown-function', `Unknown function @${name}${suggest(name, [...fns, ...Object.keys(ACTIONS)])}`, line); return undefined }
    if (!tick()) return undefined
    const each = name === 'Each' && r.args[1]?.k === 'Str' ? (r.args[1].v as string) : null
    const args = r.args.map((a: R, i: number) => {
      const added = each !== null && i === 2 && !scope.has(each)
      if (added) scope.add(each!)
      const x = bld(a, d) ?? NULL
      if (added) scope.delete(each!)
      return x
    })
    if (ar && (args.length < ar[0] || args.length > ar[1] ||
      (name === 'Set' && args[0].k !== 'StateRef') || (name === 'Reset' && !args.every((a: Expr) => a.k === 'StateRef')))) {
      warn('bad-args', `@${name} called with the wrong arguments`, line); return undefined
    }
    return { k: 'Comp', name, args }
  }

  function action(r: R, d: number): Expr | undefined {
    if (!tick()) return undefined
    const args = r.args.map((a: R) => bld(a, d) ?? NULL)
    if (args.length !== 1 || args[0].k !== 'Arr') { warn('bad-args', 'Action takes one array of actions', line); return undefined }
    return { k: 'Comp', name: 'Action', args }
  }

  function el(r: R, d: number, key?: string): ElNode | undefined {
    const name: string = r.name
    if (DISALLOWED.has(name)) { warn('disallowed', `${name} is not supported`, line); return undefined }
    if (!has(registry, name)) { warn('unknown-component', `Unknown component ${name}${suggest(name, Object.keys(registry))}`, line); return undefined }
    if (d + 1 > MAX_DEPTH) { limit(`elements nested deeper than ${MAX_DEPTH}`); return undefined }
    if (!tick()) return undefined
    maxD = Math.max(maxD, d + 1)
    const params = registry[name].params
    const props: Record<string, Expr> = {}
    let bad = false
    r.args.forEach((a: R, i: number) => {
      const ps = params[i]
      if (!ps) { if (i === params.length) warn('too-many-args', `${name} takes at most ${params.length} arguments`, line); return }
      const v = bld(a, d + 1)
      if (v && ps.enum && v.k === 'Str' && !ps.enum.includes(v.v)) { warn('bad-enum', `${name}.${ps.name} must be one of ${ps.enum.join(', ')}, got "${v.v}"`, line); return }
      if (ps.type === 'bind' && v?.k !== 'StateRef' && !r.partial) { warn('bad-bind', `${name}.${ps.name} must be a $variable`, line); bad = true }
      props[ps.name] = v ?? NULL
    })
    if (bad) return undefined
    if (!r.partial) {
      const miss = params.find((ps) => ps.required && (!props[ps.name] || props[ps.name].k === 'Null'))
      if (miss) { warn('missing-prop', `${name} needs ${miss.name}`, line); return undefined }
    }
    return { k: 'El', type: 'el', name, ...(key ? { key } : {}), props, partial: !!r.partial }
  }

  let root: ElNode | null = null
  if (defs.has('root')) {
    const x = ref('root', 0)
    if (x && isEl(x)) root = x
    else if (x) warn('root-not-component', 'root must be a component')
  } else if (complete) warn('no-root', 'no "root = ..." statement')
  if (complete) {
    for (const n of unresolved) warn('unresolved', `"${n}" is used but never defined`)
    for (const n of used) if (!stateMap.has(n)) warn('undeclared-state', `$${n} is used but not declared (add "$${n} = <default>")`)
  }
  return {
    root, states: Object.fromEntries(stateMap), warnings, unresolved: [...unresolved], incomplete,
    stats: { statements: nstmt > MAX_STATEMENTS ? MAX_STATEMENTS : nstmt, nodes, depth: maxD },
  }
}

/** Plain-text summary (<= 600 chars) for iMessage/Telegram and the model's history: titles, headings, text, stats, table head. */
export function fallbackText(parse: BuiParse, data?: unknown): string {
  const env = makeEnv(parse.states, data)
  const ev = (e?: Expr): unknown => {
    if (!e) return undefined
    try { return evalExpr(e, env) } catch (x) { if (x instanceof TooHeavy) return undefined; throw x }
  }
  const s = (e?: Expr) => { const v = ev(e); return v == null || typeof v === 'object' ? '' : String(v) }
  const lines: string[] = []
  const add = (t: string) => { if (t.trim()) lines.push(t.trim()) }
  const kids = (e: Expr) => { if (isEl(e)) walk(e); else if (e.k === 'Arr') e.els.forEach(kids); else if (e.k === 'Comp') [ev(e)].flat().forEach((x) => x && isEl(x as Expr) && walk(x as ElNode)) }
  const walk = (n: ElNode) => {
    const P = n.props
    switch (n.name) {
      case 'Card': case 'Accordion': add(s(P.title)); break
      case 'Heading': case 'Text': case 'Tag': add(s(P.text)); break
      case 'Tab': add(s(P.label)); break
      case 'Stat': add(`${s(P.label)}: ${s(P.value)} ${s(P.unit)}`); break
      case 'Table': {
        const cols = (ev(P.columns) as any[] | undefined) ?? []
        const rows = (ev(P.rows) as any[] | undefined) ?? []
        if (Array.isArray(cols)) {
          add(cols.map((c) => c?.label ?? c?.key ?? '').join(' | '))
          if (Array.isArray(rows)) for (const r of rows.slice(0, 3)) add(cols.map((c, i) => (Array.isArray(r) ? r[i] : r && typeof r === 'object' && typeof c?.key === 'string' && Object.hasOwn(r, c.key) ? r[c.key] : '') ?? '').join(' | '))
        }
        break
      }
    }
    Object.values(P).forEach(kids)
  }
  if (parse.root) walk(parse.root)
  const out = lines.join('\n')
  return out.length > FALLBACK_CHARS ? out.slice(0, FALLBACK_CHARS - 3) + '...' : out
}
