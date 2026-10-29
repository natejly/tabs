import { SSE_CHANNELS, SSE_PING, SSE_STALL_MS } from '@boathouse/protocol'
import { useEffect, useRef } from 'react'
import { getConnection } from './api'
import { backoffMs, buildEventsUrl, decodeFrame, type SseMessage } from './lib/sse'

interface Options {
  agentId?: string
  /** Ask the server for the live `activity` line (it only pays for summaries while someone wants them). */
  activity?: boolean
  /** Highest updatedSeq already known; reconnects resume from the latest value of `getSince()`. */
  getSince?: () => number
  onMessage: (m: SseMessage) => void
  /** Called on every (re)connect so callers can refetch state they may have missed. */
  onOpen?: () => void
}

/** EventSource with a one-shot ticket, manual reconnect (so `since` is refreshed each time) and backoff. */
export function useEvents(opts: Options, deps: unknown[]): void {
  const ref = useRef(opts)
  ref.current = opts
  useEffect(() => {
    let es: EventSource | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    let stopped = false

    const connect = async () => {
      try {
        const conn = await getConnection()
        if (stopped) return
        const r = await fetch(`${conn.url}/api/events/ticket`, { method: 'POST', headers: { authorization: `Bearer ${conn.token}` } })
        if (!r.ok) throw new Error(`ticket ${r.status}`)
        const { ticket } = (await r.json()) as { ticket: string }
        if (stopped) return
        es = new EventSource(buildEventsUrl(conn, ticket, { agentId: ref.current.agentId, since: ref.current.getSince?.(), activity: ref.current.activity }))
        // After Mac sleep a socket can look open yet never deliver again, with no `onerror`. Any frame (the server pings every 15 s) rearms this.
        const mine = es
        const arm = () => {
          clearTimeout(watchdog)
          watchdog = setTimeout(() => { mine.close(); retry() }, SSE_STALL_MS)
        }
        es.onopen = () => { attempt = 0; arm(); ref.current.onOpen?.() }
        es.onerror = () => {
          clearTimeout(watchdog)
          es?.close()
          retry()
        }
        es.addEventListener(SSE_PING, arm)
        for (const channel of SSE_CHANNELS) {
          es.addEventListener(channel, (ev) => {
            arm()
            const m = decodeFrame(channel, (ev as MessageEvent<string>).data)
            if (m) ref.current.onMessage(m)
          })
        }
      } catch {
        retry()
      }
    }
    const retry = () => {
      if (stopped) return
      timer = setTimeout(connect, backoffMs(attempt++))
    }
    void connect()
    return () => {
      stopped = true
      clearTimeout(timer)
      clearTimeout(watchdog)
      es?.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
}
