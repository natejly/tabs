/** What a third-party MCP tool does, decided locally. Pure: no network, no store. Unknown is a write. */
export type ToolClass = 'read' | 'write' | 'send' | 'delete'
export interface Annotations { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean }
/** The maintainer's own statement about exact tool names (a catalog entry). */
export interface ClassTable { risky?: Record<string, 'send' | 'delete'>; reads?: string[] }

const SEND = new Set(['send', 'post', 'reply', 'publish'])
const DELETE = new Set(['delete', 'remove', 'archive', 'trash', 'invite', 'share', 'grant', 'revoke', 'pay', 'charge', 'refund', 'transfer'])

/** First word of a tool name, split on `_`, `-`, spaces, dots or camelCase, lower-cased. `API-post-page` gives `api`. */
export const leadingVerb = (name: string): string => {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  return (spaced.split(/[\s_\-./:]+/).find((w) => w) ?? '').toLowerCase()
}

/** The four known boolean hints of an untrusted annotations object; anything else is dropped. Undefined when none survive. */
export function cleanAnnotations(a: unknown): Annotations | undefined {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return undefined
  const o = a as Record<string, unknown>
  const out: Annotations = {}
  for (const k of ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const) if (typeof o[k] === 'boolean') out[k] = o[k] as boolean
  return Object.keys(out).length ? out : undefined
}

export function classify(tool: { name: string; annotations?: Annotations }, o: { table?: ClassTable; trustHints?: boolean } = {}): ToolClass {
  const t = o.table
  const risky = t?.risky && Object.prototype.hasOwnProperty.call(t.risky, tool.name) ? t.risky[tool.name] : undefined
  if (risky) return risky
  if (t?.reads?.includes(tool.name)) return 'read'
  const verb = leadingVerb(tool.name)
  const a = tool.annotations
  // the leading verb tightens whatever the hints say
  if (SEND.has(verb)) return 'send'
  if (DELETE.has(verb) || a?.destructiveHint === true) return 'delete'
  if (a?.readOnlyHint === true && o.trustHints === true) return 'read'
  return 'write'
}

/** Whether `next` is at least as strict as `prev` for one tool's hints (nothing loosened). */
export const loosens = (prev: Annotations | undefined, next: Annotations | undefined): boolean =>
  (next?.readOnlyHint === true && prev?.readOnlyHint !== true) || (prev?.destructiveHint === true && next?.destructiveHint !== true)
