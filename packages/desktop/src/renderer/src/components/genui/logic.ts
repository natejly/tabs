// Pure logic for the genui renderer (no React, no DOM): state seeding, binding coercion, send payloads, data hygiene.
export type Vars = Record<string, unknown>

/** Null-prototype object, so a `$__proto__` var or key is just data. */
export const bag = (): Vars => Object.create(null) as Vars

const MAX_CLEAN_NODES = 100_000
/**
 * Copies untrusted data (the Bot's `data`, saved owner state): drops `__proto__`, and defuses objects shaped like a
 * parse-tree element (`k: 'El'`) so data can never become a component. Bounded in depth and size.
 */
export function cleanData(v: unknown, budget = { n: MAX_CLEAN_NODES }, depth = 0): unknown {
  if (v === null || typeof v !== 'object') return typeof v === 'function' || typeof v === 'symbol' ? null : v
  if (--budget.n < 0 || depth > 32) return null
  if (Array.isArray(v)) return v.map((x) => cleanData(x, budget, depth + 1))
  const o = bag()
  for (const [k, x] of Object.entries(v)) {
    if (k === '__proto__') continue
    o[k] = k === 'k' && x === 'El' ? 'El_' : cleanData(x, budget, depth + 1)
  }
  return o
}

const kind = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v)

/**
 * Current `$var` values: the declared defaults, overridden by each layer (saved owner state, then edits).
 * Only declared names survive (a spec change that drops a var drops its saved value), and a layer value is
 * ignored when its type no longer matches a non-null default.
 */
export function seedState(declared: Vars, ...layers: (Vars | null | undefined)[]): Vars {
  const out = bag()
  for (const k of Object.keys(declared)) out[k] = declared[k]
  for (const layer of layers) {
    if (!layer) continue
    for (const k of Object.keys(declared)) {
      if (!Object.hasOwn(layer, k)) continue
      const d = declared[k], x = cleanData(layer[k])
      if (d === null || d === undefined || kind(d) === kind(x)) out[k] = x
    }
  }
  return out
}

export type BindKind = 'text' | 'number' | 'date' | 'bool' | 'select'
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/

/** What a control writes into its `$var`: NumberInput a number (null when empty), DatePicker YYYY-MM-DD or '', Checkbox a boolean. */
export function coerceBind(kind: BindKind, raw: unknown, o: { min?: number; max?: number } = {}): unknown {
  switch (kind) {
    case 'number': {
      if (raw === '' || raw === null || raw === undefined) return null
      let n = typeof raw === 'number' ? raw : Number(raw)
      if (!Number.isFinite(n)) return null
      if (typeof o.min === 'number') n = Math.max(o.min, n)
      if (typeof o.max === 'number') n = Math.min(o.max, n)
      return n
    }
    case 'date': {
      const m = typeof raw === 'string' ? DAY.exec(raw) : null
      if (!m) return ''
      const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!))
      return d.getUTCFullYear() === +m[1]! && d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]! ? raw : ''
    }
    case 'bool': return raw === true || raw === 'true' || raw === 1
    default: return raw === null || raw === undefined ? '' : String(raw)
  }
}

export const MAX_LABEL = 2048
/**
 * Body for POST /api/genui/:id/send. `context` is what the button's @ToAssistant evaluated (the vars it named);
 * nothing else from the UI state is added. Only an own-property plain object is sent as `state`.
 */
export function sendPayload(send: { label: string; context: unknown }): { label: string; state?: Vars } {
  const label = send.label.slice(0, MAX_LABEL)
  const c = send.context
  if (c === null || c === undefined) return { label }
  const state = bag()
  if (typeof c === 'object' && !Array.isArray(c)) { for (const [k, v] of Object.entries(c)) if (k !== '__proto__') state[k] = cleanData(v) }
  else state.value = cleanData(c)
  return { label, state }
}

/** A non-empty string for display from any evaluated value. */
export const show = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
