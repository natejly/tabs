import { log } from '../../log.js';
import type { Ctx } from '../../ctx.js'
import { SlotError } from '../../slots.js'
import { lineOf, mergeSegments } from './merge.js'
import { meetings, segsOf, speakerNames, type Rec } from './store.js'

export const docId = (id: string) => `meeting:${id}`
const rag = (ctx: Ctx) => { try { return ctx.slots.get('retrieval') } catch (e) { if (e instanceof SlotError) return undefined; throw e } }

/** Queue the merged transcript for the retrieval slot (a same-text upsert is a no-op there). No provider: nothing. */
export function indexMeeting(ctx: Ctx, m: Rec): void {
  rag(ctx)?.upsert({ id: docId(m.id), owner: m.agentId, kind: 'meeting', ref: m.id, title: m.title, text: mergeSegments(segsOf(ctx, m.id)).map((s) => lineOf(s, speakerNames(ctx, m.id))).join('\n'), source: 'meetings', updatedAt: Date.now(), chunker: 'transcript' })
}
export const unindexMeeting = (ctx: Ctx, id: string): void => rag(ctx)?.remove(docId(id))

const live = new Set<string>()
/** Every 30 s: live meetings are re-indexed, and each once more after it stops recording. Exported for tests. */
export function sweep(ctx: Ctx): void {
  for (const m of meetings(ctx).list()) {
    const going = m.state === 'recording' || m.state === 'processing'
    if (!going && !live.delete(m.id)) continue
    if (m.state === 'recording') live.add(m.id)
    try { indexMeeting(ctx, m) } catch (e) { log.error('meetings', '[meetings] index failed:', { extra: e instanceof Error ? e.message : e }) }
  }
}
/** Every meeting, finished ones included: at boot and hourly, so transcripts recorded before the index existed (or while the engine was down) become searchable. Same-text upserts are no-ops. */
export function sweepAll(ctx: Ctx): void {
  for (const m of meetings(ctx).list()) try { indexMeeting(ctx, m) } catch (e) { log.error('meetings', '[meetings] index failed:', { extra: e instanceof Error ? e.message : e }) }
}
export function startSweep(ctx: Ctx): () => void {
  sweepAll(ctx)
  const t = setInterval(() => sweep(ctx), 30_000), all = setInterval(() => sweepAll(ctx), 3_600_000)
  t.unref(); all.unref()
  return () => { clearInterval(t); clearInterval(all) }
}
