import type { Ctx } from '../../ctx.js'
import type { Sandbox } from '../../slots.js'
import type { ToolCtx, ToolDef } from '../../tools/types.js'
import { taintReadable } from '../files/readable.js'
import { taint } from '../files/tools.js'
import { boxPrefs } from './boxes.js'

/**
 * The box mounts the Bot's files folder (attachments included) and keeps its own disk between turns, so any box tool can hand untrusted
 * bytes back to the model. Every box tool runs through `guarded`: the turn takes the sources readable in the files folder (the sandbox rule),
 * plus every source the box was exposed to in an earlier turn. The turn's sources are then written to the box's record, host-side, until
 * the box is reset: a clean turn that cats what a tainted one downloaded is tainted too.
 */
// ponytail: the record is a set of sources with no per-file detail, so one web visit taints every later box use until reset; per-path tracking would need the box's own file log.
export const exposed = (ctx: Ctx, id: string): string[] => boxPrefs(ctx).get(id)?.exposed ?? []

export function taintBox(c: ToolCtx): void {
  const { ctx } = c, id = c.t.agent.id
  taintReadable(c)
  for (const s of exposed(ctx, id)) taint(c, s)
  const have = exposed(ctx, id), more = [...c.turn.sources].filter((s) => !have.includes(s))
  if (more.length) boxPrefs(ctx).put({ ...(boxPrefs(ctx).get(id) ?? { id }), exposed: [...have, ...more] })
}

export const guarded = (t: ToolDef): ToolDef => ({ ...t, run: (i, c) => (taintBox(c), t.run(i, c)) })

/** Reset wipes the box's disk, so the record goes with it (after the wipe succeeds: a failed reset leaves the bytes). */
export function clearExposure(ctx: Ctx, id: string): void {
  const p = boxPrefs(ctx).get(id)
  if (p?.exposed) { const { exposed: _gone, ...rest } = p; boxPrefs(ctx).put(rest) }
}
export const clearedOnReset = (ctx: Ctx, box: Sandbox): Sandbox => {
  const reset = box.reset.bind(box)
  return Object.assign(box, { reset: async (id: string) => { await reset(id); clearExposure(ctx, id) } })
}
