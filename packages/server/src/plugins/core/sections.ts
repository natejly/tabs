import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import { rawCtx } from '../../rawctx.js'

const FLAG = 'core.sections.audited'

/**
 * Core sections (Generative UI, Code, Computers, Self-improvement). Fast and idempotent: no shell-outs, only the Bot list and one setting.
 * - `deck` is no longer a plugin: its tools belong to `genui`. A Bot's stored `deck` becomes `genui` (so a rollback still sees Decks on) and a global `deck` off entry is dropped.
 * - `genui` is part of Core (always on), so stored lists of other Bots stay as they were: `idsFor` unions it at read time, like the first fold.
 * - computer, mac, code, python and selfimprove keep their own per-Bot switches and are not touched: a Bot that had mac on keeps it, one that did not stays off.
 * Once, the audit log records which Bots genui or decks newly reached.
 */
export function migrateSections(ctx: Ctx): void {
  const disabled = ctx.settings.get().disabledPlugins
  if (disabled.includes('deck')) rawCtx(ctx).settings.put({ disabledPlugins: disabled.filter((i) => i !== 'deck') }, 'owner')
  const hadDeck: string[] = [], newlyOn: string[] = []
  for (const a of ctx.agents.list()) {
    if (a.kind !== 'bot' || !a.plugins) continue
    if (!a.plugins.includes('genui')) newlyOn.push(a.id)
    if (!a.plugins.includes('deck')) continue
    hadDeck.push(a.id)
    ctx.agents.update(a.id, { plugins: [...new Set(a.plugins.map((i) => (i === 'deck' ? 'genui' : i)))] })
  }
  if (!kvGet(ctx.db, FLAG)) {
    if (newlyOn.length || hadDeck.length) ctx.audit.log('core_sections', undefined, { generativeUi: newlyOn, hadDeck })
    kvSet(ctx.db, FLAG, '1')
  }
}
