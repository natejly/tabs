import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { rawCtx } from '../../rawctx.js'
import { LEGACY_PLUGINS } from '../builtin.js'

const FLAG = 'core.fold.audited'

/**
 * partOfCore plugins are always on, so stored Bot lists stay untouched (idsFor unions them at read time; a rollback sees the owner's lists).
 * Every boot drops them from `disabledPlugins`; once, the audit log records what that widened so the owner can see it.
 */
export function migrateFold(ctx: Ctx): void {
  const folded = ctx.plugins.list().filter((m) => m.partOfCore).map((m) => m.id)
  const disabled = ctx.settings.get().disabledPlugins
  const undisabled = folded.filter((i) => disabled.includes(i))
  if (!kvGet(ctx.db, FLAG)) {
    const newlyOn: Record<string, string[]> = {}
    for (const a of ctx.agents.list()) {
      if (a.kind !== 'bot') continue
      const cur = a.plugins ?? LEGACY_PLUGINS
      const added = folded.filter((i) => !cur.includes(i))
      if (added.length) newlyOn[a.id] = added
    }
    if (Object.keys(newlyOn).length || undisabled.length) ctx.audit.log('core_fold', undefined, { folded, newlyOn, undisabled })
    kvSet(ctx.db, FLAG, '1')
  }
  if (undisabled.length) rawCtx(ctx).settings.put({ disabledPlugins: disabled.filter((i) => !folded.includes(i)) }, 'owner')
}
