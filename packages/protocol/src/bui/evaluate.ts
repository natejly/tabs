import { EVAL_MS, MAX_CALLS } from './limits.js'
import { isEl, type ElNode, type Expr } from './types.js'

/** Thrown when a render exceeds its call budget or deadline; the renderer shows "Too heavy to draw". */
export class TooHeavy extends Error {
  constructor() { super('too heavy to draw') }
}

export interface Env {
  /** `$vars` by name (no `$`). */
  state: Record<string, unknown>
  data: unknown
  budget: { calls: number; deadline: number }
  now?: Date
  /** Collected evaluation errors (never thrown). */
  errors?: string[]
  /** Loop variables bound by @Each, by name. */
  locals?: Record<string, unknown>
}
export const makeEnv = (state: Record<string, unknown>, data: unknown, now?: Date): Env => ({
  state, data, now, errors: [], budget: { calls: MAX_CALLS, deadline: Date.now() + EVAL_MS },
})
const err = (env: Env, m: string) => { if (env.errors && env.errors.length < 20) env.errors.push(m) }

// ---- value helpers: lenient coercion, null on nonsense ----
const own = (o: unknown, k: string): unknown => (o !== null && typeof o === 'object' && Object.hasOwn(o, k) ? (o as any)[k] : null)
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'boolean' ? +v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)
const fin = (n: number): number | null => (Number.isFinite(n) ? n : null)
const str = (v: unknown): string => (v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const eq = (a: unknown, b: unknown): boolean =>
  a == null || b == null ? a == b : typeof a === 'object' || typeof b === 'object' ? JSON.stringify(a) === JSON.stringify(b) : str(a) === str(b)
/** <0, 0, >0, or NaN when not comparable. */
const cmp = (a: unknown, b: unknown): number => {
  if (typeof a === 'string' && typeof b === 'string' && (isNaN(num(a)) || isNaN(num(b)))) return a < b ? -1 : a > b ? 1 : 0
  return num(a) - num(b)
}
const nums = (a: unknown[]) => a.flat().map(num).filter(Number.isFinite)
const pad = (n: number) => String(n).padStart(2, '0')
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const parseDay = (v: unknown): Date | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(str(v))
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null
}
const utcIso = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
const OPS: Record<string, (a: unknown, b: unknown) => boolean> = {
  '==': eq, '!=': (a, b) => !eq(a, b),
  '>': (a, b) => cmp(a, b) > 0, '<': (a, b) => cmp(a, b) < 0, '>=': (a, b) => cmp(a, b) >= 0, '<=': (a, b) => cmp(a, b) <= 0,
  contains: (a, b) => str(a).toLowerCase().includes(str(b).toLowerCase()),
}

interface Fn { sig: string; doc: string; lazy?: boolean; run: (a: unknown[], env: Env, raw: Expr[]) => unknown }
const agg = (f: (n: number[]) => number | null) => (a: unknown[]) => { const n = nums(a); return n.length ? f(n) : null }
const rnd = (v: unknown, d: unknown) => { const x = num(v), f = 10 ** (num(d) || 0); return fin(Math.round((x + Number.EPSILON * Math.sign(x)) * f) / f) }

/** The @function library: pure, sync, no I/O. The parser accepts exactly these names (plus the built-in actions). */
export const FUNCTIONS: Record<string, Fn> = {
  Count: { sig: 'Count(array)', doc: 'number of items', run: ([a]) => arr(a).length },
  First: { sig: 'First(array)', doc: 'first item or null', run: ([a]) => arr(a)[0] ?? null },
  Last: { sig: 'Last(array)', doc: 'last item or null', run: ([a]) => arr(a).at(-1) ?? null },
  Sum: { sig: 'Sum(array)', doc: 'total of the numbers (0 if none)', run: ([...a]) => nums(a).reduce((x, y) => x + y, 0) },
  Avg: { sig: 'Avg(array)', doc: 'average of the numbers, null if none', run: agg((n) => n.reduce((x, y) => x + y, 0) / n.length) },
  Min: { sig: 'Min(array | a, b, ...)', doc: 'smallest number', run: agg((n) => Math.min(...n)) },
  Max: { sig: 'Max(array | a, b, ...)', doc: 'largest number', run: agg((n) => Math.max(...n)) },
  Round: { sig: 'Round(n, decimals?)', doc: 'round to decimals (default 0)', run: ([n, d]) => rnd(n, d) },
  Abs: { sig: 'Abs(n)', doc: 'absolute value', run: ([n]) => fin(Math.abs(num(n))) },
  Floor: { sig: 'Floor(n)', doc: 'round down', run: ([n]) => fin(Math.floor(num(n))) },
  Ceil: { sig: 'Ceil(n)', doc: 'round up', run: ([n]) => fin(Math.ceil(num(n))) },
  Pow: { sig: 'Pow(base, exp)', doc: 'base to the power exp, null if not a number', run: ([b, e]) => fin(num(b) ** num(e)) },
  Sqrt: { sig: 'Sqrt(n)', doc: 'square root, null if negative', run: ([n]) => fin(Math.sqrt(num(n))) },
  Log: { sig: 'Log(n, base?)', doc: 'natural log, or log in base', run: ([n, b]) => fin(b == null ? Math.log(num(n)) : Math.log(num(n)) / Math.log(num(b))) },
  Flatten: { sig: 'Flatten(array)', doc: 'one level of nesting removed', run: ([a]) => arr(a).flat() },
  Sort: {
    sig: 'Sort(array, field?, "asc"|"desc")', doc: 'sorted copy, by field of each row if given',
    run: ([a, f, dir]) => {
      const k = (x: unknown) => (f ? own(x, str(f)) : x)
      const s = [...arr(a)].sort((x, y) => {
        const p = k(x), q = k(y)
        if (p == null || q == null) return p == null ? (q == null ? 0 : 1) : -1
        const c = cmp(p, q)
        return Number.isNaN(c) ? 0 : c
      })
      return dir === 'desc' ? s.reverse() : s
    },
  },
  Filter: {
    sig: 'Filter(array, field, op, value)', doc: 'rows where field op value; op is == != > < >= <= contains (contains ignores case)',
    run: ([a, f, op, v]) => { const t = Object.hasOwn(OPS, str(op)) ? OPS[str(op)] : undefined; return t ? arr(a).filter((r) => t(own(r, str(f)), v)) : [] },
  },
  Each: {
    sig: 'Each(array, "var", template)', doc: 'repeat template for every item; use var inside it (e.g. var.name); component templates make a list of components',
    lazy: true,
    run: (_, env, [a, v, tpl]) => {
      const items = arr(ev(a, env)), name = str(ev(v, env))
      return items.map((item) => {
        spend(env)
        return isEl(tpl) ? subst(tpl, name, item) : ev(tpl, { ...env, locals: { ...env.locals, [name]: item } })
      })
    },
  },
  Map: { sig: 'Map(array, field)', doc: 'the field of every row (data.rows.field does the same)', run: ([a, f]) => arr(a).map((r) => own(r, str(f))) },
  Slice: { sig: 'Slice(array, start, end?)', doc: 'part of an array (or text)', run: ([a, s, e]) => (Array.isArray(a) || typeof a === 'string' ? a.slice(num(s) || 0, e == null ? undefined : num(e)) : []) },
  Concat: { sig: 'Concat(a, b, ...)', doc: 'join values into one text', run: (a) => a.map(str).join('') },
  Format: {
    sig: 'Format(n, decimals?)', doc: 'number with thousands separators and fixed decimals, e.g. 1,234.50',
    run: ([n, d]) => {
      const x = num(n), k = Math.min(Math.max(Math.trunc(num(d) || 0), 0), 20)
      return Number.isFinite(x) ? x.toLocaleString('en-US', { minimumFractionDigits: k, maximumFractionDigits: k }) : null
    },
  },
  Upper: { sig: 'Upper(text)', doc: 'upper case', run: ([s]) => str(s).toUpperCase() },
  Join: { sig: 'Join(array, sep?)', doc: 'items as one text, separator default ", "', run: ([a, s]) => arr(a).map(str).join(s == null ? ', ' : str(s)) },
  Today: { sig: 'Today()', doc: 'today as YYYY-MM-DD', run: (_, env) => isoDay(env.now ?? new Date()) },
  AddDays: {
    sig: 'AddDays(date, n)', doc: 'date (YYYY-MM-DD) plus n days',
    run: ([d, n]) => { const t = parseDay(d), k = num(n); if (!t || !Number.isFinite(k)) return null; t.setUTCDate(t.getUTCDate() + Math.trunc(k)); return utcIso(t) },
  },
  FormatDate: {
    sig: 'FormatDate(date, "short"|"long")', doc: 'short: Mar 4, 2026; long: Wednesday, March 4, 2026',
    run: ([d, s]) => {
      const t = parseDay(d)
      return t ? t.toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', day: 'numeric', ...(s === 'long' ? { weekday: 'long', month: 'long' } : { month: 'short' }) } as const) : null
    },
  },
  If: { sig: 'If(cond, a, b)', doc: 'a when cond is true, else b (only the chosen one is computed)', lazy: true, run: (_, env, [c, a, b]) => (truthy(ev(c, env)) ? ev(a, env) : b ? ev(b, env) : null) },
  Eq: { sig: 'Eq(a, b)', doc: 'true when equal (1 equals "1")', run: ([a, b]) => eq(a, b) },
}

const truthy = (v: unknown) => !!v && !(Array.isArray(v) && !v.length)
const spend = (env: Env) => { if (--env.budget.calls < 0 || Date.now() > env.budget.deadline) throw new TooHeavy() }

const toExpr = (v: unknown): Expr =>
  v == null ? { k: 'Null' } : typeof v === 'string' ? { k: 'Str', v } : typeof v === 'number' ? { k: 'Num', v } : typeof v === 'boolean' ? { k: 'Bool', v }
    : Array.isArray(v) ? { k: 'Arr', els: v.map(toExpr) } : typeof v === 'object' && (v as any).k === 'El' ? (v as ElNode) : { k: 'Obj', entries: Object.entries(v as object).map(([k, x]) => [k, toExpr(x)]) }

/** Replaces loop-variable refs by literal values in a component template (everything else stays dynamic). */
function subst(e: Expr, n: string, v: unknown): Expr {
  const s = (x: Expr) => subst(x, n, v)
  switch (e.k) {
    case 'Ref': return e.n === n ? toExpr(v) : e
    case 'El': return { ...e, key: undefined, props: Object.fromEntries(Object.entries(e.props).map(([k, x]) => [k, s(x)])) }
    case 'Arr': return { k: 'Arr', els: e.els.map(s) }
    case 'Obj': return { k: 'Obj', entries: e.entries.map(([k, x]) => [k, s(x)]) }
    case 'BinOp': return { ...e, left: s(e.left), right: s(e.right) }
    case 'UnaryOp': return { ...e, operand: s(e.operand) }
    case 'Ternary': return { k: 'Ternary', cond: s(e.cond), then: s(e.then), else: s(e.else) }
    case 'Member': return { ...e, obj: s(e.obj) }
    case 'Index': return { ...e, obj: s(e.obj), index: s(e.index) }
    case 'Comp': return { ...e, args: e.args.map(s) }
    default: return e
  }
}

function ev(e: Expr, env: Env): unknown {
  switch (e.k) {
    case 'Str': case 'Num': case 'Bool': return e.v
    case 'Null': return null
    case 'Arr': spend(env); return e.els.map((x) => ev(x, env))
    case 'Obj': spend(env); return Object.fromEntries(e.entries.map(([k, x]) => [k, ev(x, env)]))
    case 'StateRef': return own(env.state, e.n)
    case 'Data': return env.data ?? null
    case 'Ref': return own(env.locals, e.n)
    case 'El': return e
    case 'UnaryOp': { const v = ev(e.operand, env); return e.op === '!' ? !truthy(v) : fin(-num(v)) }
    case 'Ternary': return truthy(ev(e.cond, env)) ? ev(e.then, env) : ev(e.else, env)
    case 'Member': {
      const o = ev(e.obj, env)
      if (Array.isArray(o)) return e.field === 'length' ? o.length : o.map((r) => own(r, e.field))
      return typeof o === 'string' && e.field === 'length' ? o.length : own(o, e.field)
    }
    case 'Index': {
      const o = ev(e.obj, env), i = ev(e.index, env)
      if (Array.isArray(o) || typeof o === 'string') { const n = num(i); return Number.isInteger(n) && n >= 0 && n < o.length ? o[n] : null }
      return own(o, str(i))
    }
    case 'BinOp': return binop(e.op, e.left, e.right, env)
    case 'Comp': {
      spend(env)
      if (!Object.hasOwn(FUNCTIONS, e.name)) return null // actions only run through evalAction
      const f = FUNCTIONS[e.name]
      return f.lazy ? f.run([], env, e.args) : f.run(e.args.map((a) => ev(a, env)), env, e.args)
    }
    default: return null
  }
}

function binop(op: string, l: Expr, r: Expr, env: Env): unknown {
  const a = ev(l, env)
  if (op === '&&') return truthy(a) ? ev(r, env) : a
  if (op === '||') return truthy(a) ? a : ev(r, env)
  const b = ev(r, env)
  switch (op) {
    case '+': return typeof a === 'string' || typeof b === 'string' ? str(a) + str(b) : fin(num(a ?? 0) + num(b ?? 0))
    case '-': return fin(num(a) - num(b))
    case '*': return fin(num(a) * num(b))
    case '/': return fin(num(a) / num(b))
    case '%': return fin(num(a) % num(b))
    default: return OPS[op] && op !== 'contains' ? OPS[op](a, b) : null
  }
}

/** Evaluates an expression; never throws except `TooHeavy`. Errors are null and listed in `env.errors`. */
export function evalExpr(e: Expr, env: Env): unknown {
  try { return ev(e, env) } catch (x) {
    if (x instanceof TooHeavy) throw x
    err(env, x instanceof Error ? x.message : String(x))
    return null
  }
}

export interface ActionResult { sets: Record<string, unknown>; resets: string[]; send?: { label: string; context: unknown }; open?: string }

/** Runs an action expression (`@Set`, `@Reset`, `@ToAssistant`, `@OpenUrl`, `Action([...])`) without side effects; the caller applies the result. */
export function evalAction(a: Expr, env: Env): ActionResult {
  const out: ActionResult = { sets: Object.create(null), resets: [] }
  const run = (x: Expr) => {
    if (x.k === 'Arr') return x.els.forEach(run)
    if (x.k !== 'Comp') return
    const v = (i: number) => evalExpr(x.args[i] ?? { k: 'Null' }, { ...env, state: { ...env.state, ...out.sets } })
    const name = (i: number) => { const s = x.args[i]; return s?.k === 'StateRef' ? s.n : null }
    switch (x.name) {
      case 'Action': return x.args.forEach(run)
      case 'Set': { const n = name(0); if (n !== null) { out.sets[n] = v(1); out.resets = out.resets.filter((r) => r !== n) } return }
      case 'Reset': for (let i = 0; i < x.args.length; i++) { const n = name(i); if (n !== null) { delete out.sets[n]; out.resets.push(n) } } return
      case 'ToAssistant': out.send = { label: str(v(0)), context: x.args[1] ? v(1) : null }; return
      case 'OpenUrl': out.open = str(v(0)); return
    }
  }
  try { run(a) } catch (x) {
    if (x instanceof TooHeavy) throw x
    err(env, x instanceof Error ? x.message : String(x))
  }
  out.sets = { ...out.sets }
  return out
}
