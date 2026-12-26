import type { Ctx } from '../../ctx.js'
import { intoHeld } from './queuepause.js'
import { sessions, type HeldMsg, type Rec } from './store.js'

/**
 * Words on their way to an engine, stored until it answers. Two places hold them: messages sent while a session starts (no process yet, so they live in their own row: the starting
 * code holds its own copy of the record and would write over them), and messages handed to a process that has not begun a turn on them (`Rec.unread`).
 */
const rows = (ctx: Ctx) => ctx.store<{ id: string; msgs: HeldMsg[] }>('claude_code_unsent')

export function keepStarting(ctx: Ctx, id: string, msgs: readonly HeldMsg[] | undefined): void {
  if (msgs?.length) rows(ctx).put({ id, msgs: [...msgs] })
  else if (rows(ctx).get(id)) rows(ctx).del(id)
}
export const startingOf = (ctx: Ctx, id: string): HeldMsg[] => rows(ctx).get(id)?.msgs ?? []

/** Boot: what was sent to a session that was still starting goes back into its queue, paused. `skip` = a session still being taken over, which keeps its row. */
export function recoverStarting(ctx: Ctx, skip: (id: string) => boolean): Rec[] {
  return rows(ctx).list().flatMap((r) => {
    if (skip(r.id)) return []
    rows(ctx).del(r.id)
    const s = sessions(ctx).get(r.id)
    if (!s || !r.msgs.length) return []
    intoHeld(s, r.msgs)
    s.queuePaused = true
    return [s]
  })
}

/** Handed to the engine as a turn (or a cut into one): kept until `answered`. A goal change keeps its own once-only record. */
export function handed(s: Rec, msgs: readonly HeldMsg[]): void {
  const mine = msgs.filter((m) => !m.goal && m.from !== 'system' && m.text)
  if (mine.length) s.unread = [...(s.unread ?? []), ...mine]
}

/** The engine began a turn: its init, or the main thread's next message (while a steer is cutting the old turn, that message is still the old turn's). True when the record changed. */
export function answered(s: Rec, m: { type: string; subtype?: string; parent_tool_use_id?: string | null }, cutting: boolean): boolean {
  if (!s.unread || !((m.type === 'system' && m.subtype === 'init') || (m.type === 'assistant' && !m.parent_tool_use_id && !cutting))) return false
  delete s.unread
  return true
}

/** Its process is gone: what it never answered goes back into the queue, marked, and waits for the owner. True when there was any. */
export function giveBack(s: Rec): boolean {
  if (!s.unread?.length) { delete s.unread; return false }
  for (const m of s.unread) m.lost = true
  s.held = [...s.unread, ...(s.held ?? [])] // they went out before anything still queued
  delete s.unread
  s.queuePaused = true
  return true
}

/** The messages an automatic continuation carries: only what the engine never got, never the owner's queue. A slash command stays queued: it cannot be joined to words. */
export const lostWords = (s: Rec): HeldMsg[] => (s.held ?? []).filter((m) => m.lost && !m.cmd)
/** They went out with the continuation: out of the queue, and unread again until the new process answers. */
export function resent(s: Rec, msgs: readonly HeldMsg[]): void {
  if (!msgs.length) return
  const left = (s.held ?? []).filter((m) => !msgs.includes(m))
  if (left.length) s.held = left
  else { delete s.held; delete s.queuePaused }
  handed(s, msgs.map(({ lost: _l, ...m }) => m))
}
