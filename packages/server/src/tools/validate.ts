import type { ToolDef } from './types.js'

type Schema = { properties?: Record<string, { type?: unknown } | undefined>; required?: string[] }

const isType = (t: string, v: unknown): boolean => {
  switch (t) {
    case 'string': return typeof v === 'string'
    // Models often send numbers and booleans as strings; tools coped before, so only reject what is clearly wrong.
    case 'number': return (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))
    case 'integer': return (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^-?\d+$/.test(v.trim()))
    case 'boolean': return typeof v === 'boolean' || v === 'true' || v === 'false'
    case 'array': return Array.isArray(v)
    case 'object': return !!v && typeof v === 'object' && !Array.isArray(v)
    case 'null': return v === null
    default: return true
  }
}
const typeName = (p: { type?: unknown } | undefined): string => (Array.isArray(p?.type) ? p.type.join('|') : typeof p?.type === 'string' ? p.type : 'any')

/**
 * Top-level check of a call's input against the tool's schema: required keys and primitive types only.
 * Returns a message the model can fix from, or undefined when the input is fine. Nested shapes stay the tool's job.
 * Side effect (contract): numeric strings for number/integer keys and 'true'/'false' for boolean keys are
 * coerced IN PLACE on `input`, so handlers always see typed values. Call it before the handler on the same object.
 */
export function validateInput(def: Pick<ToolDef, 'name' | 'properties' | 'required' | 'inputSchema'>, input: Record<string, unknown>): string | undefined {
  const schema: Schema = def.inputSchema ? (def.inputSchema as Schema) : { properties: def.properties as Schema['properties'], required: def.required }
  const props = schema.properties ?? {}
  const problems: string[] = []
  for (const k of schema.required ?? []) if (input[k] === undefined) problems.push(`missing required '${k}'`)
  for (const [k, v] of Object.entries(input)) {
    const p = props[k]
    if (v === undefined || v === null || !p?.type) continue // null stands for "not set" on optional keys
    const types = Array.isArray(p.type) ? p.type : [p.type]
    if (typeof v === 'string' && !types.includes('string')) {
      const hit = types.find((t) => (t === 'number' || t === 'integer' || t === 'boolean') && isType(t, v))
      if (hit) { input[k] = hit === 'boolean' ? v === 'true' : Number(v); continue }
    }
    if (!types.some((t) => typeof t === 'string' && isType(t, v))) problems.push(`'${k}' must be ${typeName(p)}, got ${Array.isArray(v) ? 'array' : typeof v}`)
  }
  if (!problems.length) return undefined
  const req = new Set(schema.required ?? [])
  const shape = Object.entries(props).map(([k, p]) => `${k}${req.has(k) ? '' : '?'}: ${typeName(p)}`).join(', ')
  return `Invalid input for ${def.name}: ${problems.join('; ')}${shape ? `; expected {${shape}}` : ''}`
}
