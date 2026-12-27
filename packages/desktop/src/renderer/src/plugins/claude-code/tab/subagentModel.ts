import { modelDisplay } from '../../../lib/modelDisplay'

export interface SubModel { id: string; /** Where it came from: the subagent's own messages, the Agent call's `model` param, or the main session. */ source: 'reported' | 'input' | 'inherited'; label: string; /** An alias ("haiku") that no model this session has seen pins to a version: shown muted and italic until its first message confirms it. */ approx?: true }

const id = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() && v.trim() !== 'inherit' ? v.trim() : undefined)
const family = (m: string): string | undefined => /(fable|mythos|opus|sonnet|haiku)/i.exec(m)?.[1]?.toLowerCase()
const versioned = (m: string): boolean => modelDisplay(m).includes('.')

/** An alias to the full name of the model it stands for: the session's own catalog label first, else a model of that family this session has already seen (the main one, or another subagent's). Unresolvable: undefined. */
function resolveAlias(alias: string, known: readonly string[], catalog: readonly { id: string; label: string }[]): string | undefined {
  const c = catalog.find((m) => m.id === alias)
  if (c && c.label && c.label !== alias && /\d/.test(c.label)) return modelDisplay(alias, c.label)
  const f = family(alias)
  const seen = f ? known.find((k) => family(k) === f && versioned(k)) : undefined
  return seen ? modelDisplay(seen) : undefined
}

/** The model a subagent runs on, best source first: what its own messages reported, else the Agent call's `model` (a provisional label before its first message), else the main session's. Names come from the shared modelDisplay, same as the composer. */
export function subagentModel(o: { reported?: string; input?: unknown; inherited?: string; /** Full model ids this session has seen, to pin an alias to a version. */ known?: readonly string[]; catalog?: readonly { id: string; label: string }[] }): SubModel | undefined {
  const pick = (v: string | undefined, source: SubModel['source']): SubModel | undefined => (v ? { id: v, source, label: modelDisplay(v) } : undefined)
  const input = id(o.input)
  if (!id(o.reported) && input && !versioned(input)) {
    const full = resolveAlias(input, [...(o.known ?? []), ...(o.inherited ? [o.inherited] : [])], o.catalog ?? [])
    return { id: input, source: 'input', label: full ?? modelDisplay(input), ...(full ? {} : { approx: true as const }) }
  }
  return pick(id(o.reported), 'reported') ?? pick(input, 'input') ?? pick(id(o.inherited), 'inherited')
}
