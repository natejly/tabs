import type { BrowserClientMsg, BrowserServerMsg } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { getConnection } from '../api'
import { bearerProtocol, wsUrl } from '../plugins/computer/screen'
import type { BrowserState } from './browserTab'

export interface Frame { data: string; w: number; h: number }
/** The Bot's browser, live: state + the latest frame. Reconnects with backoff; `send` is a no-op while disconnected. The token travels as a subprotocol, never in the URL. */
export function useBrowserFeed(agentId: string, on: boolean): { state?: BrowserState; frame?: Frame; live: boolean; send(m: BrowserClientMsg): void } {
  const [state, setState] = useState<BrowserState>()
  const [frame, setFrame] = useState<Frame>()
  const [live, setLive] = useState(false)
  const ws = useRef<WebSocket | null>(null)
  useEffect(() => {
    if (!on) return
    let dead = false, timer: ReturnType<typeof setTimeout> | undefined, attempt = 0
    const open = async () => {
      try {
        const c = await getConnection()
        if (dead) return
        const s = new WebSocket(wsUrl(c.url, `/api/boathouse-browser/${encodeURIComponent(agentId)}/ws`), [bearerProtocol(c.token)])
        ws.current = s
        s.onopen = () => { attempt = 0; setLive(true) }
        s.onmessage = (e) => {
          try {
            const m = JSON.parse(String(e.data)) as BrowserServerMsg
            if (m.t === 'state') setState(m)
            else if (m.t === 'frame') setFrame({ data: m.data, w: m.w, h: m.h })
          } catch { /* ignore a bad frame */ }
        }
        s.onclose = () => { setLive(false); if (ws.current === s) ws.current = null; if (!dead) timer = setTimeout(() => void open(), Math.min(8000, 1000 * 2 ** attempt++)) }
        s.onerror = () => {}
      } catch { if (!dead) timer = setTimeout(() => void open(), Math.min(8000, 1000 * 2 ** attempt++)) }
    }
    void open()
    return () => { dead = true; clearTimeout(timer); ws.current?.close(); ws.current = null; setLive(false) }
  }, [agentId, on])
  const send = useCallback((m: BrowserClientMsg) => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m)) }, [])
  return { state, frame, live, send }
}
