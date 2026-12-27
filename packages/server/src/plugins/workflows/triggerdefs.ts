// Apart from triggers.ts: the loader reads this while the plugins are still being imported.
import type { WorkflowTriggerKind } from '@boathouse/protocol'
import { dur, type WorkflowTriggers } from './engine.js'

/** What a definition may declare; nothing fires until the owner switches that trigger on. */
export const KINDS: WorkflowTriggerKind[] = ['every', 'daily', 'webhook', 'issues', 'pulls']
export const MIN_EVERY = 60_000
export function triggersOf(raw: unknown, label: string): WorkflowTriggers | undefined {
  if (raw === undefined) return undefined
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${label}: "triggers" must be an object.`)
  const t = raw as Record<string, unknown>
  const unknown = Object.keys(t).find((k) => !(KINDS as string[]).includes(k))
  if (unknown) throw new Error(`${label}: unknown trigger "${unknown}". Use ${KINDS.join(', ')}.`)
  const out: WorkflowTriggers = {}
  if (t.every !== undefined) {
    if (dur(t.every as never) < MIN_EVERY) throw new Error(`${label}: "every" must be at least one minute, such as "30m".`)
    out.every = t.every as string | number
  }
  if (t.daily !== undefined) {
    if (typeof t.daily !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.daily)) throw new Error(`${label}: "daily" is a time such as "09:00".`)
    out.daily = t.daily
  }
  for (const k of ['webhook', 'issues', 'pulls'] as const) if (t[k]) out[k] = true
  return out
}
