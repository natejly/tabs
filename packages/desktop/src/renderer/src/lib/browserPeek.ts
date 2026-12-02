import type { BrowserServerMsg } from '@boathouse/protocol'
import type { StageItem } from './stage'

/**
 * Read-only watching of a Bot's browser (chat thumbnail, tab hover card). Pure pieces: one shared connection per Bot (opened on the first
 * subscriber, closed with the last), a trailing throttle for frames, and which tab a click should land on. Nothing here ever sends.
 */
export const PEEK_FRAME_MS = 500 // <= 2 fps
/** The chat's live page card refreshes its thumbnail at most once a second. */
export const CARD_FRAME_MS = 1000

export type PeekOpen = (agentId: string, onMsg: (m: BrowserServerMsg) => void) => () => void
export function createPeekHub(open: PeekOpen) {
  const feeds = new Map<string, { cbs: Set<(m: BrowserServerMsg) => void>; close(): void }>()
  return {
    subscribe(agentId: string, cb: (m: BrowserServerMsg) => void): () => void {
      let f = feeds.get(agentId)
      if (!f) {
        const cbs = new Set<(m: BrowserServerMsg) => void>()
        f = { cbs, close: open(agentId, (m) => cbs.forEach((c) => c(m))) }
        feeds.set(agentId, f)
      }
      f.cbs.add(cb)
      return () => {
        const cur = feeds.get(agentId)
        if (!cur || !cur.cbs.delete(cb) || cur.cbs.size) return
        feeds.delete(agentId); cur.close()
      }
    },
    open: (agentId: string): boolean => feeds.has(agentId),
  }
}

/** Leading + trailing throttle: at most one call per `ms`, always ending on the latest value. `cancel` drops a pending call. */
export function throttle<T>(ms: number, fn: (v: T) => void, now: () => number = Date.now) {
  let last = -Infinity, timer: ReturnType<typeof setTimeout> | undefined, pending: { v: T } | undefined
  const run = (v: T) => { last = now(); fn(v) }
  const call = (v: T) => {
    const wait = last + ms - now()
    if (wait <= 0) { clearTimeout(timer); timer = undefined; pending = undefined; run(v); return }
    pending = { v }
    timer ??= setTimeout(() => { timer = undefined; const p = pending; pending = undefined; if (p) run(p.v) }, wait)
  }
  return Object.assign(call, { cancel() { clearTimeout(timer); timer = undefined; pending = undefined } })
}

/** The Bot's browser tab a thumbnail click should focus: a botweb tab (the focused one first, else the last), else the screencast Browser tab (opened if absent). */
export function browserTabFor(tabs: Pick<StageItem, 'id' | 'kind' | 'botId' | 'ref'>[], botId: string, focus: string | null): { id: string } | { open: { kind: 'browser'; ref: string; botId: string; title: string } } {
  const mine = tabs.filter((t) => t.botId === botId && (t.kind === 'botweb' || t.kind === 'browser'))
  const web = mine.filter((t) => t.kind === 'botweb')
  const hit = web.find((t) => t.id === focus) ?? web.at(-1) ?? mine.find((t) => t.id === focus) ?? mine.at(-1)
  return hit ? { id: hit.id } : { open: { kind: 'browser', ref: botId, botId, title: 'Browser' } }
}
