import { SNOOZE_FOREVER } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { setFlag } from './flags.js'
import { autoSettleDue, wake, type SettleRules } from './lifestate.js'
import { liveRec } from './runner.js'
import { env as clock, sessions } from './store.js'

/** The owner's automatic-settle rules (Settings > Coding): 7 idle days and "when its PR merges or closes" by default, like T3. */
export function settleRules(ctx: Ctx): SettleRules {
  const v = (k: string): unknown => ctx.settings.pluginSetting('claude-code', k)
  const days = typeof v('autoSettleDays') === 'number' ? Math.max(0, Math.min(90, Math.floor(v('autoSettleDays') as number))) : 7
  return { days, onMerge: v('autoSettleOnMerge') !== false, keepPrs: v('autoSettleKeepPrs') === true }
}

/** From the 15 s tick, even with every client closed: snoozes that ended wake, and sessions that qualify settle. */
export function sweepLifecycle(ctx: Ctx): void {
  const now = clock.now()
  const rules = settleRules(ctx)
  for (const s0 of sessions(ctx).list()) {
    const s = liveRec(ctx, s0.id) ?? s0
    if (s.snoozedUntil && s.snoozedUntil !== SNOOZE_FOREVER && s.snoozedUntil <= now && wake(s)) { sessions(ctx).put(s); continue }
    if (autoSettleDue(s, rules, now)) { try { setFlag(ctx, s.id, 'settled', true) } catch { /* it started again meanwhile */ } }
  }
}
