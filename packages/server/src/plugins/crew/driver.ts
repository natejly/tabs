import type { BotFrom, Crew, Entry, MentionChip } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import type { ThreadDriver } from '../types.js'
import { isStop } from './mentions.js'
import { hasRead, Room, type RoomMsg } from './room.js'
import { crews } from './store.js'
import { CtxWeakMap } from '../../rawctx.js'
import { cancelAllTyped } from '../agents/cancelall.js'
import { completeExchange } from '../agents/exchange.js'
import { stopAllWorkers } from '../../tools/task.js'

/** Longest wait for a stopped floor to wind down before a new one opens. */
const UNWIND_MS = 10_000
const floors = new CtxWeakMap<Map<string, Room>>()
const of = (ctx: Ctx) => floors.get(ctx) ?? (floors.set(ctx, new Map()), floors.get(ctx)!)
/** One send at a time per crew: two owner posts mid-wave must never open two rooms. */
const chains = new CtxWeakMap<Map<string, Promise<unknown>>>()
const serial = <T,>(ctx: Ctx, crewId: string, fn: () => Promise<T>): Promise<T> => {
  const m = chains.get(ctx) ?? (chains.set(ctx, new Map()), chains.get(ctx)!)
  const next = (m.get(crewId) ?? Promise.resolve()).catch(() => undefined).then(fn)
  m.set(crewId, next)
  void next.finally(() => { if (m.get(crewId) === next) m.delete(crewId) }).catch(() => undefined)
  return next
}
/** Crews the owner stopped: Bot messages open no room until the owner posts again. */
const quiet = new CtxWeakMap<Set<string>>()
const quietSet = (ctx: Ctx) => quiet.get(ctx) ?? (quiet.set(ctx, new Set()), quiet.get(ctx)!)

/** Messages a crew got while the server was on hold or stopping, by crew: no room may open then, so they wait on disk for the next start. Also one that a still open room may answer: the stop can cut that room off. */
const WAITING = 'crewwaiting'
const waiting = (ctx: Ctx): Record<string, RoomMsg[]> => JSON.parse(kvGet(ctx.db, WAITING) || '{}') as Record<string, RoomMsg[]>
const drop = (ctx: Ctx, crewId?: string): void => {
  const w = waiting(ctx)
  if (crewId === undefined ? Object.keys(w).length : w[crewId]) kvSet(ctx.db, WAITING, crewId === undefined ? '{}' : JSON.stringify({ ...w, [crewId]: undefined }))
}
function openRoom(ctx: Ctx, crew: Crew, msg: RoomMsg): Room {
  const map = of(ctx)
  const room = new Room(ctx, crew, msg)
  map.set(crew.id, room)
  const work = ctx.loop.trackAux(crew.id) // between two Bots' turns no turn runs, and the room is still at work
  void room.done.finally(() => { work.end(); if (map.get(crew.id) === room) map.delete(crew.id) })
  return room
}
/**
 * At the start: each crew that got messages meanwhile opens one room, on the owner's last one if there is any. The others join it, so a Bot that wrote still gets its answer.
 * A room that was open during the stop may have dealt with a message already: a Bot that had its turn on it is not asked again, and one that everybody had a turn on opens nothing.
 */
export function openWaiting(ctx: Ctx): void {
  const all = waiting(ctx)
  drop(ctx)
  for (const [id, kept] of Object.entries(all)) {
    const crew = crews(ctx).get(id)
    if (!crew) continue
    const bots = crew.memberIds.filter((b) => { const a = ctx.agents.get(b); return !!a && !a.archived })
    const msgs = kept.map((m) => ({ ...m, read: bots.filter((b) => hasRead(ctx, crew, b, m.id)) })).filter((m) => m.from || m.read.length < bots.length)
    if (!msgs.length || of(ctx).get(id)?.active || ctx.settings.get().halted) continue
    const first = msgs.filter((m) => m.by === 'owner').at(-1) ?? msgs[0]!
    const room = openRoom(ctx, crew, first)
    for (const m of msgs) if (m !== first) room.inject(m)
  }
}

/** The open room of a crew thread, if one is running. */
export const roomOf = (ctx: Ctx, crewId: string): Room | undefined => {
  const f = of(ctx).get(crewId)
  return f?.active ? f : undefined
}

/**
 * The crew thread is the transcript scope `crew.id`. An owner message halts whatever is in flight and opens a new room; a Bot's
 * message (message_bot) joins the open room, or opens one when the thread is quiet.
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
    const stopWords = owner && (isStop(req.text) || cancelAllTyped(req))
    const taint = req.inheritSources?.length ? req.inheritSources : owner || from ? [] : [initiator]
    const msg: RoomMsg = { id: entry.entryId, by: owner ? 'owner' : from ? from.agentId : initiator, text: req.text, chips: owner ? chips : undefined, ...(from ? { from } : {}), ...(taint.length ? { taint } : {}) }
    // A server that is stopping lets an open room finish, and that room reads the thread: it answers this one too. Told in the same step as the message is stored, so no Bot reads it without its @mention (and could pass).
    if (owner && !stopWords && ctx.boot.quiet) roomOf(ctx, crew.id)?.mention(msg)
    return serial(ctx, crew.id, async () => {
      const map = of(ctx)
      const open = map.get(crew.id)
      // "stop", "everyone stop", "cancel all": halts every running and queued Bot turn and their workers, and opens no room. A room's workers run under the crew id and each member's.
      if (stopWords) {
        quietSet(ctx).add(crew.id)
        open?.stop()
        for (const id of [crew.id, ...crew.memberIds]) stopAllWorkers(ctx, id)
        drop(ctx, crew.id)
        return { dispatched: true, mode: 'started' as const }
      }
      if (owner) quietSet(ctx).delete(crew.id)
      else if (quietSet(ctx).has(crew.id)) {
        // The owner stopped the room: a Bot's message waits in the thread and answers nobody.
        if (from) completeExchange(ctx, from, { id: crew.id, name: crew.name }, '')
        return { dispatched: true, mode: 'queued' as const }
      }
      if (!owner && open?.active) {
        open.inject(msg)
        return { dispatched: true, mode: 'queued' as const }
      }
      if (ctx.boot.quiet) {
        const w = waiting(ctx)
        kvSet(ctx.db, WAITING, JSON.stringify({ ...w, [crew.id]: [...(w[crew.id] ?? []), msg] }))
        return { dispatched: true, mode: 'queued' as const }
      }
      if (open) {
        open.stop() // a new owner message halts everything in flight
        // L10: the message is already stored; a member stuck in a call that ignores the abort cannot hold the thread (the old room is left behind, stopped).
        let tm: NodeJS.Timeout | undefined
        await Promise.race([open.done, new Promise<void>((r) => { tm = setTimeout(r, UNWIND_MS) })])
        clearTimeout(tm)
      }
      openRoom(ctx, crew, msg)
      return { dispatched: true, mode: 'started' as const }
    })
  },
  interrupt(ctx, id) {
    quietSet(ctx).add(id)
    drop(ctx, id)
    const f = roomOf(ctx, id)
    f?.stop()
    stopAllWorkers(ctx, id) // the room's background workers run under the crew id; Stop ends them with the room
    return !!f
  },
  interruptAll(ctx) {
    for (const f of of(ctx).values()) f.stop()
    drop(ctx)
  },
}

/** Resolves when the crew's room has finished (tests). */
export const roomIdle = async (ctx: Ctx, crewId: string): Promise<void> => { while (of(ctx).get(crewId)) await of(ctx).get(crewId)!.done }
