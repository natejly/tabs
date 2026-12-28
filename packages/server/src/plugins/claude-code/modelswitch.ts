import type { Query } from '@anthropic-ai/claude-agent-sdk'
import { engineLabel } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { HttpError, errMsg } from '../../util.js'
import { windowFor } from './ctxcalc.js'
import { sessionDefault } from './defaultmodel.js'
import { liveQuery } from './runner.js'
import { save } from './save.js'
import type { Rec } from './store.js'

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type Effort = (typeof EFFORTS)[number]
export interface SwitchRes { applied: 'now' | 'next-turn'; model?: string; effort?: string; fast?: boolean; ultrathink?: boolean }
type Switchable = Query & { setTurnConfig?: (c: { model?: string; effort?: string; serviceTier?: string }) => void }

/**
 * Change a session's model and/or effort while it lives. The engine is asked first (a model it refuses changes nothing), then the record,
 * so a resume or a restart uses the new choice:
 *  - Claude Code over the SDK: `Query.setModel()` and `applyFlagSettings({ effortLevel })` take effect on the very next request ("now").
 *    A session in the terminal (pty) or one that is not running takes it when it next starts ("next-turn").
 *  - Codex: the choice rides the next `turn/start` ("next-turn").
 *  - Any other engine cannot switch: 409 with a plain sentence.
 */
export async function switchModel(ctx: Ctx, s: Rec, want: { model?: string; effort?: Effort; fast?: boolean; ultrathink?: boolean; option?: { id: string; value: string } }): Promise<SwitchRes> {
  const eng = s.engine ?? 'claude-code'
  if (eng === 'acp' && want.option) return switchAgentOption(ctx, s, want.option)
  if (eng !== 'claude-code' && eng !== 'codex') throw new HttpError(409, `${engineLabel(s)} cannot switch its model mid-session. Use Continue on to move the work to another model.`)
  if (want.ultrathink !== undefined && eng !== 'claude-code') throw new HttpError(409, 'Ultrathink is a Claude Code option.')
  if (!want.model && !want.effort && want.fast === undefined && want.ultrathink === undefined) throw new HttpError(400, 'Pick a model or an effort')
  const live = liveQuery(ctx, s.id)
  const q = live && !live.pty ? (live.query as Switchable) : undefined
  const runs = want.model === 'default' && eng === 'claude-code' ? sessionDefault(ctx, s) : want.model === 'default' ? undefined : want.model // Default is what its row names: Claude Code asked for "no model" takes its built-in one, not the owner's
  let applied: SwitchRes['applied'] = 'next-turn'
  try {
    if (eng === 'codex') q?.setTurnConfig?.({ ...(want.model ? { model: want.model } : {}), ...(want.effort ? { effort: want.effort } : {}), ...(want.fast !== undefined ? { serviceTier: want.fast ? 'fast' : 'default' } : {}) })
    else if (q && typeof q.setModel === 'function') {
      if (want.model) await q.setModel(runs)
      if (want.effort && typeof q.applyFlagSettings === 'function') await q.applyFlagSettings({ effortLevel: want.effort } as never)
      if (want.fast !== undefined && typeof q.applyFlagSettings === 'function') await q.applyFlagSettings({ fastMode: want.fast } as never)
      applied = 'now'
    }
  } catch (e) { throw new HttpError(400, errMsg(e)) }
  const r = live?.rec ?? s // a live session's record is the runner's own object; writing a copy would be overwritten by its next save
  if (want.fast !== undefined) r.fast = want.fast
  if (want.ultrathink !== undefined) { if (want.ultrathink) r.ultrathink = true; else delete r.ultrathink }
  if (want.model) {
    delete r.usingFallback
    if (want.model === 'default' && eng === 'claude-code') delete r.model // unset, so a later start finds the owner's default again
    else r.model = want.model
    if (r.context && eng === 'claude-code' && runs) { const max = windowFor(undefined, undefined, runs); r.context = { ...r.context, max, pct: Math.min(100, Math.round((r.context.tokens / max) * 100)) }; delete r.context.breakdown } // the ring follows the new model's window at once
  }
  if (want.effort) r.effort = want.effort
  save(ctx, r, true)
  return { applied, ...(r.model ?? want.model ? { model: r.model ?? want.model } : {}), ...(r.effort ? { effort: r.effort } : {}), ...(r.fast !== undefined ? { fast: r.fast } : {}), ...(r.ultrathink ? { ultrathink: true } : {}) }
}

/** Other (ACP) agents: one of the settings the agent itself listed (model or thinking level), applied to the running session. */
async function switchAgentOption(ctx: Ctx, s: Rec, want: { id: string; value: string }): Promise<SwitchRes> {
  const live = liveQuery(ctx, s.id)
  const q = live?.query as { setOption?: (id: string, value: string) => Promise<void> } | undefined
  if (!live || !q?.setOption) throw new HttpError(409, 'This session is closed. Resume it to change its settings.')
  try { await q.setOption(want.id, want.value) } catch (e) { throw new HttpError(400, errMsg(e)) }
  const r = live.rec
  save(ctx, r, true)
  return { applied: 'now', ...(r.model ? { model: r.model } : {}) }
}
