import { modelDisplay } from '../../../lib/modelDisplay'

export interface SubModel { id: string; /** Where it came from: the subagent's own messages, the Agent call's `model` param, or the main session. */ source: 'reported' | 'input' | 'inherited'; label: string }

const id = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() && v.trim() !== 'inherit' ? v.trim() : undefined)

/** The model a subagent runs on, best source first: what its own messages reported, else the Agent call's `model` (a provisional label before its first message), else the main session's. Names come from the shared modelDisplay, same as the composer. */
export function subagentModel(o: { reported?: string; input?: unknown; inherited?: string }): SubModel | undefined {
  const pick = (v: string | undefined, source: SubModel['source']): SubModel | undefined => (v ? { id: v, source, label: modelDisplay(v) } : undefined)
  return pick(id(o.reported), 'reported') ?? pick(id(o.input), 'input') ?? pick(id(o.inherited), 'inherited')
}
