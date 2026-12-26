import type { CodeAgentOption, EngineCommand } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'

/**
 * What an ACP agent says it can be set to: `configOptions` (or the older `models`) on session/new, and `config_option_update`.
 * Only the model and the thinking level are offered. A mode or any other switch of the agent's could turn its own asking off, and Tabs' cards depend on it.
 */
export const LEGACY_MODEL = 'session_model' // the older `models` shape: switched with session/set_model

const str = (v: unknown, max = 120): string => (typeof v === 'string' ? v.slice(0, max) : '')
const values = (list: unknown): { id: string; label: string }[] => (Array.isArray(list) ? list : []).flatMap((x: any) => Array.isArray(x?.options) ? values(x.options) : str(x?.value ?? x?.modelId) ? [{ id: str(x.value ?? x.modelId), label: str(x.name) || str(x.value ?? x.modelId) }] : []).slice(0, 200)

export function readOptions(from: unknown): CodeAgentOption[] {
  const d = (from ?? {}) as Record<string, any>
  const out: CodeAgentOption[] = []
  for (const o of Array.isArray(d.configOptions) ? d.configOptions : []) {
    const kind = o?.category === 'model' || o?.id === 'model' ? 'model' : o?.category === 'thought_level' ? 'thought' : undefined
    const list = values(o?.options)
    if (kind && str(o.id) && list.length && !out.some((x) => x.kind === kind)) out.push({ id: str(o.id), name: str(o.name, 60) || str(o.id, 60), kind, current: str(o.currentValue), values: list })
  }
  const legacy = values(d.models?.availableModels)
  if (legacy.length && !out.some((x) => x.kind === 'model')) out.push({ id: LEGACY_MODEL, name: 'Model', kind: 'model', current: str(d.models.currentModelId), values: legacy })
  return out
}

const KEY = (agent: string): string => `acp.options.${agent}`
/** Kept per agent so the New tab can list its models before a session starts. */
export function cacheOptions(ctx: Ctx, agent: string, options: CodeAgentOption[]): void {
  if (options.length) kvSet(ctx.db, KEY(agent), JSON.stringify(options))
}
export function cachedModels(ctx: Ctx, agent: string): { id: string; label: string }[] {
  try { return (JSON.parse(kvGet(ctx.db, KEY(agent)) ?? '[]') as CodeAgentOption[]).find((o) => o.kind === 'model')?.values ?? [] } catch { return [] }
}

/** `available_commands_update`: the agent's own slash commands, and its skills (named with a `$`). */
export function readCommands(list: unknown): EngineCommand[] {
  return (Array.isArray(list) ? list : []).flatMap((c: any): EngineCommand[] => {
    const raw = str(c?.name, 80).replace(/^\//, ''), skill = raw.startsWith('$'), name = skill ? raw.slice(1) : raw
    if (!/^[\w:.-]{1,64}$/.test(name)) return []
    const hint = str(c.input?.hint, 60)
    return [{ name, desc: str(c.description, 200), source: skill ? 'skill' : 'command', scope: 'user', ...(hint ? { arg: `[${hint}]` } : {}) }]
  }).slice(0, 100)
}
