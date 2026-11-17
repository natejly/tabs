import type { BrowserClientMsg, BrowserServerMsg } from '@boathouse/protocol'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import { getConnection } from '../api'
import { bearerProtocol, wsUrl } from '../plugins/computer/screen'
import type { BrowserState } from './browserTab'

export interface Frame { data: string; w: number; h: number }
interface Snap { state?: BrowserState; frame?: Frame; live: boolean }
interface Conn { snap: Snap; refs: number; ws: WebSocket | null; stop(): void }
const EMPTY: Snap = { live: false }
const conns = new Map<string, Conn>()
const subs = new Map<string, Set<() => void>>()
const ping = (id: string) => subs.get(id)?.forEach((f) => f())
const sub = (id: string) => (f: () => void) => { (subs.get(id) ?? subs.set(id, new Set()).get(id)!).add(f); return () => void subs.get(id)?.delete(f) }

/** One socket per Bot for the whole window (the server allows two viewers): every tab strip chip, page and overlay of that Bot shares it. The token travels as a subprotocol, never in the URL. */
function connect(agentId: string): Conn {
  const c: Conn = { snap: EMPTY, refs: 0, ws: null, stop() {} }
  let dead = false, timer: ReturnType<typeof setTimeout> | undefined, attempt = 0
  const put = (p: Partial<Snap>) => { c.snap = { ...c.snap, ...p }; ping(agentId) }
  const open = async () => {
    try {
      const k = await getConnection()
      if (dead) return
      const s = new WebSocket(wsUrl(k.url, `/api/boathouse-browser/${encodeURIComponent(agentId)}/ws`), [bearerProtocol(k.token)])
      c.ws = s
      s.onopen = () => { attempt = 0; put({ live: true }) }
      s.onmessage = (e) => {
        try {
          const m = JSON.parse(String(e.data)) as BrowserServerMsg
          if (m.t === 'state') put({ state: m })
          else if (m.t === 'frame') put({ frame: { data: m.data, w: m.w, h: m.h } })
        } catch { /* ignore a bad frame */ }
      }
      s.onclose = () => { put({ live: false }); if (c.ws === s) c.ws = null; if (!dead) timer = setTimeout(() => void open(), Math.min(8000, 1000 * 2 ** attempt++)) }
      s.onerror = () => {}
    } catch { if (!dead) timer = setTimeout(() => void open(), Math.min(8000, 1000 * 2 ** attempt++)) }
  }
  c.stop = () => { dead = true; clearTimeout(timer); c.ws?.close(); c.ws = null }
  void open()
  return c
}
function acquire(id: string): void { const c = conns.get(id) ?? conns.set(id, connect(id)).get(id)!; c.refs++ }
function release(id: string): void { const c = conns.get(id); if (c && --c.refs <= 0) { c.stop(); conns.delete(id); ping(id) } }
const send = (id: string, m: BrowserClientMsg): void => { const ws = conns.get(id)?.ws; if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)) }
/** Tells the Bot's browser something from outside React (a closed held tab hands the page back). */
export const feedSend = send
/** The Bot's browser state if some page holds its feed open (for code outside React, such as closing a driven tab). */
export const feedStateOf = (id: string): BrowserState | undefined => conns.get(id)?.snap.state

/** The Bot's browser, live: state + the latest frame. Reconnects with backoff; `send` is a no-op while disconnected. */
export function useBrowserFeed(agentId: string, on: boolean): { state?: BrowserState; frame?: Frame; live: boolean; send(m: BrowserClientMsg): void } {
  useEffect(() => { if (!on) return; acquire(agentId); ping(agentId); return () => release(agentId) }, [agentId, on])
  const on_ = useMemo(() => sub(agentId), [agentId])
  const snap = useSyncExternalStore(on_, () => (on ? conns.get(agentId)?.snap : undefined) ?? EMPTY)
  const post = useCallback((m: BrowserClientMsg) => send(agentId, m), [agentId])
  return { state: snap.state, frame: snap.frame, live: snap.live, send: post }
}
