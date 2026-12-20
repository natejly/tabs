import type { Rec } from './store.js'

/**
 * Typed turn results (T3 automation-42): a caller hands a JSON Schema with a start; the worker is told to end with one JSON object of that shape.
 * What it wrote is checked here and the caller gets `output` (or what did not fit) next to the text.
 * ponytail: a small subset of JSON Schema (type, enum, required, properties, items, min/max, additionalProperties:false); upgrade to ajv if callers need more.
 */
export const SCHEMA_MAX = 4000
type Schema = Record<string, unknown>

/** The schema as given, or the reason it is refused. */
export function parseSchema(raw: unknown): { schema?: Schema; error?: string } {
  if (raw === undefined || raw === null || raw === '') return {}
  const v = typeof raw === 'string' ? (() => { try { return JSON.parse(raw) } catch { return undefined } })() : raw
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: '"outputSchema" must be a JSON Schema object.' }
  if (JSON.stringify(v).length > SCHEMA_MAX) return { error: `"outputSchema" is longer than ${SCHEMA_MAX} characters.` }
  return { schema: v as Schema }
}

/** The instruction appended to the brief. */
export const outputBrief = (schema: Schema): string =>
  `\n\nWhen you are done, end your final message with ONE fenced \`\`\`json block holding a single JSON value that matches this JSON Schema, and nothing after it:\n${JSON.stringify(schema)}`

const typeOf = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v)
/** Problems of `v` against `s`, each with its path; empty = fits. */
export function check(v: unknown, s: Schema, at = '$'): string[] {
  const out: string[] = []
  const t = s.type
  if (typeof t === 'string' || Array.isArray(t)) {
    const got = typeOf(v), ok = (Array.isArray(t) ? t : [t]).some((x) => x === got || (x === 'number' && got === 'integer'))
    if (!ok) return [`${at}: expected ${[t].flat().join(' or ')}, got ${got}`]
  }
  if (Array.isArray(s.enum) && !s.enum.some((e) => JSON.stringify(e) === JSON.stringify(v))) out.push(`${at}: not one of ${JSON.stringify(s.enum)}`)
  if (typeof v === 'number') {
    if (typeof s.minimum === 'number' && v < s.minimum) out.push(`${at}: below ${s.minimum}`)
    if (typeof s.maximum === 'number' && v > s.maximum) out.push(`${at}: above ${s.maximum}`)
  }
  if (typeof v === 'string') {
    if (typeof s.minLength === 'number' && v.length < s.minLength) out.push(`${at}: shorter than ${s.minLength}`)
    if (typeof s.maxLength === 'number' && v.length > s.maxLength) out.push(`${at}: longer than ${s.maxLength}`)
  }
  if (Array.isArray(v) && s.items && typeof s.items === 'object') v.forEach((x, i) => out.push(...check(x, s.items as Schema, `${at}[${i}]`)))
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>, props = (s.properties ?? {}) as Record<string, Schema>
    for (const k of Array.isArray(s.required) ? s.required : []) if (!(k in o)) out.push(`${at}: missing "${k}"`)
    for (const [k, x] of Object.entries(o)) {
      if (props[k]) out.push(...check(x, props[k], `${at}.${k}`))
      else if (s.additionalProperties === false) out.push(`${at}: unexpected "${k}"`)
    }
  }
  return out.slice(0, 10)
}

/** The last ```json block in the worker's text, else the whole text when it is JSON. */
export function extractJson(text: string): unknown {
  const tries = [...[...text.matchAll(/```json\s*([\s\S]*?)```/gi)].map((m) => m[1]!).reverse(), text]
  for (const t of tries) { try { return JSON.parse(t.trim()) } catch { /* next */ } }
  return undefined
}

/** `output: …` when the worker's last message fits the schema, else what did not; undefined when no schema was asked for. The text is worker output: callers wrap it as untrusted. */
export function outputLine(s: Pick<Rec, 'outputSchema' | 'lastText' | 'result'>): string | undefined {
  if (!s.outputSchema) return undefined
  const v = extractJson(s.result?.message ?? s.lastText ?? '')
  if (v === undefined) return 'output: none (the worker ended without a JSON block)'
  const bad = check(v, s.outputSchema)
  return bad.length ? `output: does not fit the schema: ${bad.join('; ')}` : `output: ${JSON.stringify(v).slice(0, 4000)}`
}
