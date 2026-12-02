import { SSE_CHANNELS, SSE_PING, SSE_RESYNC, SSE_STALL_MS } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, getConnection } from './api'
import { backoffMs, buildEventsUrl, decodeFrame, jitter, type SseMessage } from './lib/sse'

// Reconnects are batched so a flapping network sends one small POST per 10 s, not one per drop.
let pending = 0
let flush: ReturnType<typeof setTimeout> | undefined
function noteReconnect(): void {
  pending++
  flush ??= setTimeout(() => {
    const n = pending
    pending = 0
    flush = undefined
    void api.reportReconnects(n).catch(() => {})
  }, 10_000)
}

interface Options {
  agentId?: string
  /** Ask the server for the live `activity` line (it only pays for summaries while someone wants them). */
  activity?: boolean
  /** Highest updatedSeq already known; reconnects resume from the latest value of `getSince()`. */
  getSince?: () => number
  onMessage: (m: SseMessage) => void
  /** Called on every (re)connect so callers can refetch state they may have missed. */
  onOpen?: () => void
  /** The server's replay hit its cap, so rows after `since` were dropped: refetch history instead of trusting the stream. */
  onResync?: () => void
}

/** EventSource with a one-shot ticket, manual reconnect (so `since` is refreshed each time) and backoff. */
/** Returns whether the stream is currently open. */
export function useEvents(opts: Options, deps: unknown[]): boolean {
  const [connected, setConnected] = useState(false)
  const ref = useRef(opts)
  ref.current = opts
  useEffect(() => {
    let es: EventSource | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    let stopped = false
    let opened = false
    let connecting = false

    const connect = async () => {
      connecting = true
      try {
        const conn = await getConnection()
        if (stopped) { connecting = false; return }
        const r = await fetch(`${conn.url}/api/events/ticket`, { method: 'POST', headers: { authorization: `Bearer ${conn.token}` } })
        if (!r.ok) throw new Error(`ticket ${r.status}`)
        const { ticket } = (await r.json()) as { ticket: string }
        if (stopped) { connecting = false; return }
        es = new EventSource(buildEventsUrl(conn, ticket, { agentId: ref.current.agentId, since: ref.current.getSince?.(), activity: ref.current.activity }))
        // After Mac sleep a socket can look open yet never deliver again, with no `onerror`. Any frame (the server pings every 15 s) rearms this.
        const mine = es
        const arm = () => {
          clearTimeout(watchdog)
          watchdog = setTimeout(() => { mine.close(); setConnected(false); retry() }, SSE_STALL_MS)
        }
        es.onopen = () => { attempt = 0; setConnected(true); arm(); if (opened) noteReconnect(); opened = true; ref.current.onOpen?.() }
        es.onerror = () => {
          clearTimeout(watchdog)
          es?.close()
          setConnected(false)
          retry()
        }
        connecting = false
        es.addEventListener(SSE_PING, arm)
        es.addEventListener(SSE_RESYNC, () => { arm(); ref.current.onResync?.() })
        for (const channel of SSE_CHANNELS) {
          es.addEventListener(channel, (ev) => {
            arm()
            const m = decodeFrame(channel, (ev as MessageEvent<string>).data)
            if (m) ref.current.onMessage(m)
          })
        }
      } catch {
        connecting = false
        setConnected(false)
        retry()
      }
    }
    const retry = () => {
      if (stopped) return
      timer = setTimeout(connect, jitter(backoffMs(attempt++)))
    }
    void connect()
    // Don't sit out a backoff once the network or the window is back: retry now, whichever view is open.
    const kick = () => { if (stopped || connecting || es?.readyState === EventSource.OPEN || document.visibilityState === 'hidden') return; clearTimeout(timer); attempt = 0; void connect() }
    window.addEventListener('online', kick); window.addEventListener('focus', kick); document.addEventListener('visibilitychange', kick)
    return () => {
      window.removeEventListener('online', kick); window.removeEventListener('focus', kick); document.removeEventListener('visibilitychange', kick)
      stopped = true
      clearTimeout(timer)
      clearTimeout(watchdog)
      es?.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return connected
}
