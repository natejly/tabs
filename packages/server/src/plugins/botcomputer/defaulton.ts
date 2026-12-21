import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { actionsOf, logOf } from './state.js'

const ID = 'botcomputer'
const FLAG = 'botcomputer.defaultOn'

/** Log rows only the Bot's own computer tools write (watches and the owner's settings also log here, with the plugin off). */
const USED = new Set(['run', 'queued', 'note'])

/**
 * A Bot's list is an allowlist, so "never chosen" and "turned off" are both absence. A Bot counts as turned off when the owner
 * once switched this plugin for it (the Apps switch is audited) or it has used its computer before (a queued action or a run in its log).
 */
const choseOff = (ctx: Ctx, agentId: string): boolean =>
  ctx.audit.list({ agentId, kinds: ['app_toggled'], limit: 1000 }).some((e) => e.data.pluginId === ID)
  || actionsOf(ctx).list(agentId).length > 0 || logOf(ctx).list(agentId).some((r) => USED.has(r.kind))

/** Bot computers became on by default: once, give one to every stored Bot that never made a choice. Later choices are never touched. */
export function migrateDefaultOn(ctx: Ctx): void {
  if (kvGet(ctx.db, FLAG)) return
  const given: string[] = []
  for (const a of ctx.agents.list()) {
    if (a.kind !== 'bot' || !a.plugins || a.plugins.includes(ID) || choseOff(ctx, a.id)) continue // no stored list = a pre-v3 Bot: its list is written by core, not here
    ctx.agents.update(a.id, { plugins: [...a.plugins, ID] })
    given.push(a.id)
  }
  if (given.length) ctx.audit.log('botcomputer_default_on', undefined, { given })
  kvSet(ctx.db, FLAG, '1')
}
