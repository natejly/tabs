import { z } from 'zod'
import type { CodeEvent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'

/** The conversation that goes along when a session continues on a linked computer: its latest rows, shown above the handoff note there. The engine gets the digest; these rows are for reading. */
const KINDS = new Set(['text', 'note', 'tool_use', 'tool_result', 'task_end', 'result', 'queue', 'rewind'])
export const CARRY = { events: 2000, bytes: 4 * 1024 * 1024 }
export const Moved = z.array(z.object({ seq: z.number().int().positive(), at: z.number(), kind: z.string().max(40) }).passthrough()).max(CARRY.events)

/** Files live on the computer they were sent on, so their rows (and references) stay behind. */
const bare = (e: CodeEvent): CodeEvent => { const { attachments: _a, images: _i, ...rest } = e as CodeEvent & { attachments?: unknown; images?: unknown }; return rest as CodeEvent }

export function carried(evs: CodeEvent[]): CodeEvent[] {
  const out: CodeEvent[] = []
  let bytes = 0
  for (let i = evs.length - 1; i >= 0 && out.length < CARRY.events; i--) {
    if (!KINDS.has(evs[i]!.kind)) continue
    const e = bare(evs[i]!)
    bytes += Buffer.byteLength(JSON.stringify(e))
    if (bytes > CARRY.bytes) break
    out.push(e)
  }
  return out.reverse()
}

/** Puts them in front of the new session's own rows, which keep their order. Another server's words: unknown or malformed rows are left out. */
export function insertMoved(ctx: Ctx, id: string, evs: z.infer<typeof Moved>): number {
  let last = 0
  const good = evs.flatMap((e) => {
    const x = e as Record<string, unknown>
    const ok = e.seq > last && KINDS.has(e.kind) && ((e.kind !== 'text' && e.kind !== 'note') || typeof x.text === 'string') && (e.kind !== 'tool_use' || (typeof x.id === 'string' && typeof x.name === 'string')) && (e.kind !== 'tool_result' || (typeof x.toolUseId === 'string' && typeof x.tail === 'string'))
    if (!ok) return []
    last = e.seq
    return [bare(e as unknown as CodeEvent)]
  })
  if (!good.length) return 0
  const own = (ctx.db.prepare('SELECT data FROM claude_code_events WHERE session_id=? ORDER BY seq').all(id) as { data: string }[]).map((r) => JSON.parse(r.data) as CodeEvent)
  const ins = ctx.db.prepare('INSERT INTO claude_code_events(session_id,seq,data) VALUES(?,?,?)')
  ctx.db.transaction(() => {
    ctx.db.prepare('DELETE FROM claude_code_events WHERE session_id=?').run(id)
    for (const e of good) ins.run(id, e.seq, JSON.stringify(e))
    own.forEach((e, i) => ins.run(id, last + 1 + i, JSON.stringify({ ...e, seq: last + 1 + i })))
  })()
  return good.length
}
