import type { Query } from '@anthropic-ai/claude-agent-sdk'
import { engineLabel } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { windowFor } from './ctxcalc.js'
import { liveQuery } from './runner.js'
import { save } from './save.js'
import type { Rec } from './store.js'

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof EFFORTS)[number]
export interface SwitchRes { applied: 'now' | 'next-turn'; model?: string; effort?: string }
type Switchable = Query & { setTurnConfig?: (c: { model?: string; effort?: string }) => void }

/**
 * Change a session's model and/or effort while it lives. The engine is asked first (a model it refuses changes nothing), then the record,
 * so a resume or a restart uses the new choice:
 *  - Claude Code over the SDK: `Query.setModel()` and `applyFlagSettings({ effortLevel })` take effect on the very next request ("now").
 *    A session in the terminal (pty) or one that is not running takes it when it next starts ("next-turn").
 *  - Codex: the choice rides the next `turn/start` ("next-turn").
 *  - Any other engine cannot switch: 409 with a plain sentence.
 */
export async function switchModel(ctx: Ctx, s: Rec, want: { model?: string; effort?: Effort }): Promise<SwitchRes> {
  const eng = s.engine ?? 'claude-code'
  if (eng !== 'claude-code' && eng !== 'codex') throw new HttpError(409, `${engineLabel(s)} cannot switch its model mid-session. Use Continue on to move the work to another model.`)
  if (!want.model && !want.effort) throw new HttpError(400, 'Pick a model or an effort')
  const live = liveQuery(ctx, s.id)
  const q = live && !live.pty ? (live.query as Switchable) : undefined
  let applied: SwitchRes['applied'] = 'next-turn'
  try {
    if (eng === 'codex') q?.setTurnConfig?.({ ...(want.model ? { model: want.model } : {}), ...(want.effort ? { effort: want.effort } : {}) })
    else if (q && typeof q.setModel === 'function') {
      if (want.model) await q.setModel(want.model === 'default' ? undefined : want.model) // 'default' is the chip's Default entry: the engine's own pick
      if (want.effort && typeof q.applyFlagSettings === 'function') await q.applyFlagSettings({ effortLevel: want.effort } as never)
      applied = 'now'
    }
  } catch (e) { throw new HttpError(400, errMsg(e)) }
  const r = live?.rec ?? s // a live session's record is the runner's own object; writing a copy would be overwritten by its next save
  if (want.model) { r.model = want.model; if (r.context && eng === 'claude-code' && want.model !== 'default') { const max = windowFor(undefined, undefined, want.model); r.context = { ...r.context, max, pct: Math.min(100, Math.round((r.context.tokens / max) * 100)) }; delete r.context.breakdown } } // the ring follows the new model's window at once
  if (want.effort) r.effort = want.effort
  save(ctx, r, true)
  return { applied, ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}) }
}
