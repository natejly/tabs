import { SSE_CHANNELS, SSE_ENTRY_DELTA, SSE_PING, SSE_RESYNC, SSE_STALL_MS } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, expiredOnRemote, getConnection, refreshAuth } from './api'
import { setAuthExpired } from './lib/authState'
import { createStreamController, type ES } from './lib/sseController'
import { buildEventsUrl, decodeFrame, type SseMessage } from './lib/sse'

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
  /** False: hold no stream (a kept-alive view that is hidden). Every open EventSource counts against the browser's 6 connections per origin, so hidden views must not keep one: they reopen from `getSince()` when shown. Default true. */
  enabled?: boolean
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
  const enabled = opts.enabled !== false
  useEffect(() => {
    if (!enabled) { setConnected(false); return }
    const c = createStreamController({
      getConnection,
      fetch: (...a) => fetch(...a),
      newEventSource: (url) => new EventSource(url) as unknown as ES,
      buildUrl: (conn, ticket) => buildEventsUrl(conn, ticket, { agentId: ref.current.agentId, since: ref.current.getSince?.(), activity: ref.current.activity, delta: true }),
      deltaEvent: SSE_ENTRY_DELTA,
      channels: SSE_CHANNELS,
      pingEvent: SSE_PING,
      resyncEvent: SSE_RESYNC,
      onFrame: (channel, data) => { const m = decodeFrame(channel, data); if (m) ref.current.onMessage(m) },
      onOpen: () => ref.current.onOpen?.(),
      onResync: () => ref.current.onResync?.(),
      onConnected: setConnected,
      onReconnect: noteReconnect,
      refreshAuth,
      onAuthExpired: expiredOnRemote,
      onAuthOk: () => setAuthExpired(false),
      stallMs: SSE_STALL_MS,
      ticketMs: 10_000,
      connectMs: 20_000,
      authBackoffMs: 5 * 60_000,
    })
    c.start()
    // Don't sit out a backoff once the network or the window is back. `online` replaces even an OPEN-looking stream (half-open after a Wi-Fi switch).
    const hidden = () => document.visibilityState === 'hidden'
    const onOnline = () => c.kick(true)
    const onWake = () => { if (!hidden()) c.kick(false) }
    window.addEventListener('online', onOnline); window.addEventListener('focus', onWake); document.addEventListener('visibilitychange', onWake)
    return () => {
      window.removeEventListener('online', onOnline); window.removeEventListener('focus', onWake); document.removeEventListener('visibilitychange', onWake)
      c.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled])
  return connected
}
