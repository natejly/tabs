import type { BotFrom, Entry, FloorOverride, MentionChip } from '@boathouse/protocol'
import { kvGet, kvSet } from '../../db.js'
import type { Ctx } from '../../ctx.js'
import type { ThreadDriver } from '../types.js'
import { Floor, type FloorMsg } from './floor.js'
import { crews } from './store.js'
import { CtxWeakMap } from '../../rawctx.js'
import { cancelAllTyped } from '../agents/cancelall.js'
import { stopAllWorkers } from '../../tools/task.js'

/** Longest wait for a stopped floor to wind down before a new one opens. */
const UNWIND_MS = 10_000
const floors = new CtxWeakMap<Map<string, Floor>>()
const of = (ctx: Ctx) => floors.get(ctx) ?? (floors.set(ctx, new Map()), floors.get(ctx)!)

/** The chip the owner armed for their next message (POST /api/crews/:id/arm): read once, then gone. */
const ARM = (id: string) => `crew-arm:${id}`
export function armFloor(ctx: Ctx, crewId: string, o: FloorOverride | null): void { kvSet(ctx.db, ARM(crewId), o ? JSON.stringify(o) : '') }
export function armed(ctx: Ctx, crewId: string): FloorOverride | undefined {
  const raw = kvGet(ctx.db, ARM(crewId))
  if (!raw) return undefined
  kvSet(ctx.db, ARM(crewId), '')
  try { return JSON.parse(raw) as FloorOverride } catch { return undefined }
}

/** The open floor of a crew thread, if one is running. */
export const floorOf = (ctx: Ctx, crewId: string): Floor | undefined => {
  const f = of(ctx).get(crewId)
  return f?.active ? f : undefined
}

/**
 * The crew thread is the transcript scope `crew.id`. An owner message halts whatever is in flight and opens a new floor; a Bot's
 * message (message_bot) joins the open floor, or opens one when the thread is quiet.
 */
export const crewThreads: ThreadDriver = {
  owns: (ctx, id) => !!crews(ctx).get(id),
  async send(ctx, req) {
    const crew = crews(ctx).get(req.agentId)!
    if (ctx.tx.get(req.messageId)) return { dispatched: true, mode: 'queued' }
    const from: BotFrom | undefined = req.from
    const chips: MentionChip[] | undefined = req.mentions
    // Only the owner's own message is the owner's. A Bot's message, a finished background task or a routine report reaching the thread is not:
    // it cannot tag @everyone, its speakers run as colleagues' requests, and what it carries is untrusted.
    const initiator = from ? 'agent' : req.initiator ?? 'user'
    const owner = initiator === 'user'
    const entry: Entry = ctx.tx.add(
      crew.id, crew.threadSessionId,
      { kind: 'user_message', text: req.text, initiator, ...(owner && chips?.length ? { mentions: chips } : {}), ...(from ? { from } : {}), ...(owner && req.replyTo ? { replyTo: req.replyTo } : {}) },
      undefined, req.messageId,
    )
    // "cancel all" in a crew thread never reaches a member's sendPrompt, so stop the workers here (the floor's own halt covers their turns). Floor turns own their tasks under the crew id, so stop that and each member's.
    if (owner && cancelAllTyped(req)) for (const id of [crew.id, ...crew.memberIds]) stopAllWorkers(ctx, id)
    const map = of(ctx)
    const open = map.get(crew.id)
    const taint = req.inheritSources?.length ? req.inheritSources : owner || from ? [] : [initiator]
    const replied = owner && req.replyTo ? ctx.tx.get(req.replyTo) : undefined
    const replyBot = replied?.authorAgentId && crew.memberIds.includes(replied.authorAgentId) ? replied.authorAgentId : undefined
    // A queued send (a card button) is not a fresh chip choice: only a typed owner message consumes the armed chip.
    const ov = owner && !req.queue ? armed(ctx, crew.id) : undefined
    const msg: FloorMsg = { id: entry.entryId, by: owner ? 'owner' : from ? from.agentId : initiator, text: req.text, chips: owner ? chips : undefined, ...(replyBot ? { replyBot } : {}), ...(ov ? { floor: ov } : {}), ...(from ? { from } : {}), ...(taint.length ? { taint } : {}) }
    if (!owner && open?.active) {
      open.inject(msg)
      return { dispatched: true, mode: 'queued' }
    }
    if (open) {
      open.stop() // a new owner message halts everything in flight
      // L10: the message is already stored; a member stuck in a call that ignores the abort cannot hold the thread (the old floor is left behind, stopped).
      let tm: NodeJS.Timeout | undefined
      await Promise.race([open.done, new Promise<void>((r) => { tm = setTimeout(r, UNWIND_MS) })])
      clearTimeout(tm)
    }
    const floor = new Floor(ctx, crew, msg)
    map.set(crew.id, floor)
    void floor.done.finally(() => { if (map.get(crew.id) === floor) map.delete(crew.id) })
    return { dispatched: true, mode: 'started' }
  },
  interrupt(ctx, id) {
    const f = floorOf(ctx, id)
    f?.stop()
    return !!f
  },
  interruptAll(ctx) {
    for (const f of of(ctx).values()) f.stop()
  },
}

/** Resolves when the crew's floor has finished (tests). */
export const floorIdle = async (ctx: Ctx, crewId: string): Promise<void> => { while (of(ctx).get(crewId)) await of(ctx).get(crewId)!.done }
