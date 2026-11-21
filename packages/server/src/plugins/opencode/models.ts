export interface Ref { providerID: string; id: string }

/** Boathouse provider id -> OpenCode provider id. `local`, `claude-cli` and custom endpoints have no OpenCode counterpart. */
const PROVIDER: Record<string, string> = { anthropic: 'anthropic', openai: 'openai', fireworks: 'fireworks-ai' }

/**
 * A Bot model ('anthropic:claude-sonnet-5-5') as an OpenCode model, or undefined when OpenCode has no such provider. Also takes OpenCode's own `provider/model` form
 * (what a session records) and drops a `#variant` suffix. A bare Claude alias ('sonnet') is not a model either side can resolve, so it is undefined too.
 */
export function mapModel(model: string | undefined): Ref | undefined {
  const m = model?.trim().replace(/#[^#]*$/, '')
  if (!m) return undefined
  const colon = m.indexOf(':')
  if (colon > 0) {
    const p = PROVIDER[m.slice(0, colon)]
    return p && colon < m.length - 1 ? { providerID: p, id: m.slice(colon + 1) } : undefined
  }
  const slash = m.indexOf('/')
  return slash > 0 && slash < m.length - 1 ? { providerID: m.slice(0, slash), id: m.slice(slash + 1) } : undefined
}

export interface Listed { providerID: string; id: string; enabled?: boolean }
/** The wanted model when this OpenCode lists it (and has it enabled); else OpenCode's own default. */
export function pickListed(models: Listed[], want: Ref | undefined, fallback: Ref | undefined): { ref?: Ref; fromBot: boolean } {
  if (want && models.some((m) => m.providerID === want.providerID && m.id === want.id && m.enabled !== false)) return { ref: want, fromBot: true }
  return { ...(fallback ? { ref: fallback } : {}), fromBot: false }
}
