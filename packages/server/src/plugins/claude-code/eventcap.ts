import { codeChecklistCalls, type CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

/**
 * A session's log is capped by dropping old tool calls, their output and thinking. Words never go: messages, answers, notes and results stay however long the session gets,
 * and so do plans, questions, failed steps, the calls the checklist is built from and the call a subagent's rows hang on.
 */
export const KEEP = 5000
const RECENT = 1000, EVERY = 500
const WORDS = /^(ExitPlanMode|AskUserQuestion)$/

const rowsOf = (ctx: Ctx, id: string): CodeEvent[] => (ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=? ORDER BY seq').all(id) as { data: string }[]).flatMap((r) => { try { return [JSON.parse(r.data) as CodeEvent] } catch { return [] } })

/** The rows that may go, oldest first, a call together with its result. `before`: only rows up to this position. */
export function droppable(evs: CodeEvent[], before: number): number[][] {
  const failed = new Set<string>(), parents = new Set<string>(), results = new Map<string, number>()
  for (const e of evs) {
    if (e.kind === 'tool_result') { results.set(e.toolUseId, e.seq); if (e.isError) failed.add(e.toolUseId) }
    if ('parent' in e && typeof e.parent === 'string') parents.add(e.parent)
  }
  const calls = new Set<string>(), list = new Set(codeChecklistCalls(evs).map((c) => c.id))
  const out: number[][] = []
  for (const e of evs) {
    if (e.kind === 'tool_use') calls.add(e.id)
    if (e.seq > before) continue
    if (e.kind === 'thinking') out.push([e.seq])
    else if (e.kind === 'tool_use' && !WORDS.test(e.name) && !list.has(e.id) && !failed.has(e.id) && !parents.has(e.id)) out.push([e.seq, ...(results.has(e.id) ? [results.get(e.id)!] : [])])
    else if (e.kind === 'tool_result' && !e.isError && !calls.has(e.toolUseId)) out.push([e.seq]) // its call went in an older version's cut
  }
  return out
}

const drop = (ctx: Ctx, id: string, seqs: number[]): void => { const del = ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=? AND seq=?'); ctx.db.transaction(() => { for (const s of seqs) del.run(id, s) })() }

/** Called for every new row: past the cap it looks once in EVERY rows, and makes room for the next EVERY. */
export function capEvents(ctx: Ctx, id: string, seq: number): void {
  if (seq <= KEEP || (seq - KEEP) % EVERY !== 1) return
  const evs = rowsOf(ctx, id)
  if (evs.length <= KEEP) return
  let over = evs.length - KEEP + EVERY
  const gone: number[] = []
  for (const g of droppable(evs, seq - RECENT)) { if (over <= 0) break; gone.push(...g); over -= g.length }
  if (gone.length) drop(ctx, id, gone)
}

/** Drops every old tool call of one finished session (the owner's "Delete old tool calls"). Returns how many rows went. */
export function dropTools(ctx: Ctx, id: string): number {
  const evs = rowsOf(ctx, id), last = evs.at(-1)?.seq // the last row stays: the next one is numbered from it
  const gone = droppable(evs, Infinity).flat().filter((x) => x !== last)
  if (gone.length) drop(ctx, id, gone)
  return gone.length
}
