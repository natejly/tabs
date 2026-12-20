import type { AttachmentRef, ImageInput, MentionChip } from '@boathouse/protocol'
import type { PageContext } from './pageContext'

/**
 * Durable outbox for owner messages. Every send is written here (keyed by messageId, which the server also uses as the entry id and
 * dedupes on) before any upload or request, and removed only when the server's copy shows up in the transcript or the owner discards it.
 * After a reload, crash or quit the entries come back as "Not sent" bubbles and are replayed with the same messageId, so the
 * server's dedupe makes a replay of something that did land a no-op.
 *
 * Storage: localStorage (synchronous, so the write is done before the renderer can die). A quota error first drops image bytes from the
 * persisted copy (base64 pictures are the only large part; text, mentions and attachment ids are tiny), then the page text, and the
 * in-memory copy stays complete either way. Chosen over IndexedDB because it needs no async step that a quit could cut short.
 * Pure: storage and clock are injected, so tests simulate a reload by building a second outbox over the same fake storage.
 */

export interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

export interface OutboxEntry {
  id: string; agentId: string; text: string; images?: ImageInput[]; mentions?: MentionChip[]; replyTo?: string; queue: boolean
  /** ⌘/Ctrl+Enter: send now (cuts the step in flight). */
  now?: boolean
  /** "Send as new request": answered alongside the running turn as a side turn. */
  parallel?: boolean
  /** Already-uploaded attachments (their ids go with the send). */
  attachments: AttachmentRef[]
  /** What the owner was viewing, as sent. */
  viewing?: { kind: string; id: string; version?: number }
  /** The page chip as sent; uploaded once, then `pageRef` is reused so a retry never uploads it again. */
  page?: PageContext
  pageRef?: AttachmentRef
  at: number
  /** The server answered this send (kept only until its echo arrives). */
  sent?: boolean; sentAt?: number
  attempts: number; lastAt?: number; nextAt?: number
  /** A 4xx the server will keep refusing: auto replay stops, the bubble stays Not sent with Retry. */
  definitive?: boolean
  failed?: string
  /** Server scope (home vs local workspace) the send belongs to. */
  scope: string
  imagesDropped?: boolean
}

export const OUTBOX_KEY = 'boathouse.outbox.v1'
const SENT_TTL = 60 * 60_000 // an answered send whose echo never came is forgotten after this
export const MAX_AUTO_ATTEMPTS = 8
export const BACKOFF_BASE = 2000
export const BACKOFF_CAP = 60_000
/** Past this age a message waits for the owner's Retry: a Friday message must not reach the Bot on Monday. */
export const MAX_AUTO_AGE = 5 * 60_000
export const MIN_GAP = 3000 // forced kicks (online, focus) never hit the same send twice within this

/** Delay before the next automatic attempt after `attempts` failures: 2 s, 4 s, 8 s ... capped. */
export const backoffMs = (attempts: number, base = BACKOFF_BASE, cap = BACKOFF_CAP): number => Math.min(cap, base * 2 ** Math.max(0, attempts - 1))

/** A refusal the server will repeat (bad request, gone, too large): not worth replaying. 408 and 429 are transient. */
export function isDefinitive(e: unknown): boolean {
  const s = (e as { status?: unknown } | null)?.status
  return typeof s === 'number' && s >= 400 && s < 500 && s !== 408 && s !== 429
}

export interface Outbox {
  list(scope?: string): OutboxEntry[]
  get(id: string): OutboxEntry | undefined
  put(e: OutboxEntry): void
  patch(id: string, p: Partial<OutboxEntry>): void
  remove(id: string): void
}

const strip = (e: OutboxEntry, level: number): OutboxEntry => {
  let o = e
  if (level >= 1 && e.images?.length) o = { ...o, images: undefined, imagesDropped: true }
  if (level >= 2 && e.page) o = { ...o, page: e.pageRef ? undefined : { ...e.page, text: undefined, selection: undefined } }
  return o
}

export function createOutbox(storage: KV | null, now: () => number = Date.now, key = OUTBOX_KEY): Outbox {
  const mem = new Map<string, OutboxEntry>()
  const save = () => {
    if (!storage) return
    const all = [...mem.values()]
    for (let level = 0; level <= 2; level++) {
      try {
        if (!all.length) storage.removeItem(key)
        else storage.setItem(key, JSON.stringify({ v: 1, entries: all.map((e) => strip(e, level)) }))
        return
      } catch { /* quota or no storage: try a smaller copy */ }
    }
  }
  if (storage) {
    let raw: string | null = null
    try { raw = storage.getItem(key) } catch { /* no storage */ }
    if (raw) {
      try {
        const j = JSON.parse(raw) as { v?: number; entries?: unknown }
        if (j.v !== 1 || !Array.isArray(j.entries)) throw new Error('shape')
        for (const e of j.entries as OutboxEntry[]) {
          if (!e || typeof e.id !== 'string' || typeof e.agentId !== 'string' || typeof e.text !== 'string') continue
          if (e.sent && now() - (e.sentAt ?? e.at) > SENT_TTL) continue
          mem.set(e.id, { ...({ attachments: [], queue: false, attempts: 0, at: now(), scope: '' } as Partial<OutboxEntry>), ...e } as OutboxEntry)
        }
      } catch {
        // Keep the unreadable blob for a human instead of overwriting it, then start empty.
        try { storage.setItem(`${key}.corrupt`, raw) } catch { /* ignore */ }
        try { storage.removeItem(key) } catch { /* ignore */ }
      }
    }
  }
  return {
    list: (scope) => [...mem.values()].filter((e) => scope === undefined || e.scope === scope).sort((a, b) => a.at - b.at),
    get: (id) => mem.get(id),
    put(e) { mem.set(e.id, e); save() },
    patch(id, p) { const e = mem.get(id); if (e) { mem.set(id, { ...e, ...p }); save() } },
    remove(id) { if (mem.delete(id)) save() },
  }
}

export type AttemptResult = { status: 'sent'; mode: 'started' | 'queued' | 'steered' } | { status: 'failed'; message: string; definitive: boolean } | { status: 'skipped' }

export interface ReplayDeps {
  box: Outbox
  /** Upload the page chip as an attachment (once per entry). */
  uploadPage(page: PageContext, e: OutboxEntry): Promise<AttachmentRef | undefined>
  /** POST the send with the same messageId. */
  send(e: OutboxEntry, attachmentIds: string[]): Promise<{ mode: 'started' | 'queued' | 'steered' }>
  onStart?(e: OutboxEntry): void
  onSent?(e: OutboxEntry, mode: 'started' | 'queued' | 'steered'): void
  onFail?(e: OutboxEntry, err: unknown, definitive: boolean): void
  now?(): number
  /** setTimeout-like; returns a canceller. */
  schedule?(fn: () => void, ms: number): () => void
  errText?(e: unknown): string
}

/** One send path for the first try, Retry and automatic replay: never two requests for the same id at once, bounded backoff, stops on definitive refusals. */
export function createReplayer(d: ReplayDeps) {
  const now = d.now ?? Date.now
  const schedule = d.schedule ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
  const inflight = new Set<string>()
  let cancel: (() => void) | null = null
  let scope: string | undefined

  const eligible = (e: OutboxEntry, force: boolean): boolean => {
    if (e.sent || e.definitive || inflight.has(e.id) || now() - e.at > MAX_AUTO_AGE) return false
    if (force) return now() - (e.lastAt ?? 0) >= MIN_GAP
    return e.attempts < MAX_AUTO_ATTEMPTS && (e.nextAt ?? 0) <= now()
  }
  const arm = () => {
    cancel?.(); cancel = null
    const next = d.box.list(scope).filter((e) => !e.sent && !e.definitive && !inflight.has(e.id) && now() - e.at <= MAX_AUTO_AGE && e.attempts < MAX_AUTO_ATTEMPTS && e.failed !== undefined)
    if (!next.length) return
    const at = Math.min(...next.map((e) => e.nextAt ?? 0))
    cancel = schedule(() => { cancel = null; void kick() }, Math.max(250, at - now()))
  }

  /** `manual`: the owner pressed Retry (or this is the first try): attempts restart and a definitive refusal is tried again. */
  async function attempt(id: string, manual = false): Promise<AttemptResult> {
    const e0 = d.box.get(id)
    if (!e0 || inflight.has(id)) return { status: 'skipped' }
    inflight.add(id)
    const attempts = manual ? 1 : e0.attempts + 1
    d.box.patch(id, { attempts, lastAt: now(), definitive: false, ...(manual ? { nextAt: 0 } : {}) })
    const e = d.box.get(id)!
    d.onStart?.(e)
    try {
      let pageRef = e.pageRef
      if (e.page && !pageRef) {
        pageRef = await d.uploadPage(e.page, e)
        if (pageRef) d.box.patch(id, { pageRef }) // cached: a retry reuses it instead of uploading the page again
      }
      const r = await d.send(d.box.get(id) ?? e, [...e.attachments.map((a) => a.id), ...(pageRef ? [pageRef.id] : [])])
      // The server answered. The entry stays until its echo shows in the transcript (reconcile), but is never replayed again.
      d.box.patch(id, { sent: true, sentAt: now(), failed: undefined, nextAt: undefined })
      d.onSent?.(e, r.mode)
      return { status: 'sent', mode: r.mode }
    } catch (err) {
      const definitive = isDefinitive(err)
      const message = d.errText ? d.errText(err) : err instanceof Error ? err.message : String(err)
      d.box.patch(id, { failed: message, definitive, nextAt: now() + backoffMs(attempts) })
      d.onFail?.(d.box.get(id) ?? e, err, definitive)
      return { status: 'failed', message, definitive }
    } finally {
      inflight.delete(id)
      arm()
    }
  }

  /** Replay whatever is due. `force` (start, online, stream reconnect) ignores the backoff clock but keeps the minimum gap and never retries a definitive refusal. */
  async function kick(force = false): Promise<void> {
    const due = d.box.list(scope).filter((e) => eligible(e, force))
    for (const e of due) await attempt(e.id)
    arm()
  }
  return {
    attempt, kick,
    /** Limit automatic replay to one server scope (home vs local workspace). */
    setScope(s: string) { scope = s; arm() },
    isInflight: (id: string) => inflight.has(id),
    stop() { cancel?.(); cancel = null },
  }
}
