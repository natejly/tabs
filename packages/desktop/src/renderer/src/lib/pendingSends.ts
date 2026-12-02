import type { Entry, ImageInput, MentionChip } from '@boathouse/protocol'
import { useSyncExternalStore } from 'react'

/**
 * Owner messages shown before the server has stored them (optimistic send). Keyed by message id, which the server also uses as the
 * entry id, so its copy replaces this one in place: never a duplicate. `queued` is the client's guess (the Bot was busy at send time)
 * until the server's own flags arrive; `failed` keeps the bubble with Retry and Edit instead of dropping it.
 */
export interface PendingSend { id: string; agentId: string; text: string; images?: ImageInput[]; mentions?: MentionChip[]; replyTo?: string; queued: boolean; at: number; failed?: string }

let all: PendingSend[] = []
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())
const set = (next: PendingSend[]) => { all = next; emit() }

export function addPending(p: Omit<PendingSend, 'at'>): void { set([...all.filter((x) => x.id !== p.id), { ...p, at: Date.now() }]) }
export function failPending(id: string, message: string): void { if (all.some((x) => x.id === id)) set(all.map((x) => (x.id === id ? { ...x, failed: message } : x))) }
export function retryPending(id: string, queued: boolean): void { if (all.some((x) => x.id === id)) set(all.map((x) => (x.id === id ? { ...x, failed: undefined, queued } : x))) }
export function dropPending(id: string): void { if (all.some((x) => x.id === id)) set(all.filter((x) => x.id !== id)) }
export const pendingOf = (id: string): PendingSend | undefined => all.find((x) => x.id === id)

/** Retry and Edit for a failed bubble live with the composer that sent it (it holds the images and attachments). */
type Handlers = { retry(id: string): void; edit(id: string): void }
const handlers = new Map<string, Handlers>()
export function onPendingActions(agentId: string, h: Handlers): () => void { handlers.set(agentId, h); return () => { if (handlers.get(agentId) === h) handlers.delete(agentId) } }
export const pendingActions = (agentId: string): Handlers | undefined => handlers.get(agentId)

function useAll(): PendingSend[] { return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => all) }
export function usePending(id: string): PendingSend | undefined { return useAll().find((x) => x.id === id) }

/** A pending send as a transcript entry: after everything stored (it is the newest), with the owner's bubble flags. */
export function pendingEntry(p: PendingSend, seq: number, sessionId: string): Entry {
  return {
    seq, updatedSeq: seq, entryId: p.id, agentId: p.agentId, sessionId, createdAt: p.at,
    body: { kind: 'user_message', text: p.text, initiator: 'user', ...(p.images?.length ? { images: p.images } : {}), ...(p.mentions?.length ? { mentions: p.mentions } : {}), ...(p.replyTo ? { replyTo: p.replyTo } : {}), ...(p.queued && !p.failed ? { queued: true } : {}) },
  } as Entry
}

/** The chat's entries plus its pending sends the server has not echoed yet; a stored copy wins (it replaces the pending one by id). A send carries no thread: the server files it in the open one, the one the chat shows. */
export function withPending(entries: Entry[], pending: PendingSend[], agentId: string, sessionId: string): Entry[] {
  const mine = pending.filter((p) => p.agentId === agentId)
  if (!mine.length) return entries
  const have = new Set(entries.map((e) => e.entryId))
  const top = entries.reduce((m, e) => Math.max(m, e.seq), 0)
  const extra = mine.filter((p) => !have.has(p.id)).map((p, i) => pendingEntry(p, top + 1 + i, sessionId))
  return extra.length ? [...entries, ...extra] : entries
}

/** Drop pending sends the server has stored (their entry is in the chat). A failed one whose request did land is stored too: the stored copy wins. */
export function reconcilePending(entries: Entry[]): void {
  if (!all.length) return
  const have = new Set(entries.map((e) => e.entryId))
  const next = all.filter((p) => !have.has(p.id))
  if (next.length !== all.length) set(next)
}

export function usePendingSends(): PendingSend[] { return useAll() }
