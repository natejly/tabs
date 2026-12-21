import type { BrowserServerMsg } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { getConnection } from '../api'
import { bearerProtocol, wsUrl } from '../plugins/computer/screen'
import type { BrowserState } from './browserTab'
import { browserTabFor, createPeekHub, PEEK_FRAME_MS, throttle } from './browserPeek'
import type { Frame } from './browserFeed'
import { currentItem, openItem, stageDispatch, stageGet } from './stage'

/** Read-only socket (`/peek`): receives only. The server ignores anything sent on it, and this file has no send. Reconnects with backoff. */
const hub = createPeekHub((agentId, onMsg) => {
  let dead = false, ws: WebSocket | null = null, timer: ReturnType<typeof setTimeout> | undefined, attempt = 0
  const open = async () => {
    try {
      const c = await getConnection()
      if (dead) return
      const s = ws = new WebSocket(wsUrl(c.url, `/api/boathouse-browser/${encodeURIComponent(agentId)}/peek`), [bearerProtocol(c.token)])
      s.onopen = () => { attempt = 0 }
      s.onmessage = (e) => { try { onMsg(JSON.parse(String(e.data)) as BrowserServerMsg) } catch { /* ignore a bad frame */ } }
      s.onclose = () => { if (!dead) timer = setTimeout(() => void open(), Math.min(8000, 1000 * 2 ** attempt++)) }
      s.onerror = () => {}
    } catch { if (!dead) timer = setTimeout(() => void open(), Math.min(8000, 1000 * 2 ** attempt++)) }
  }
  void open()
  return () => { dead = true; clearTimeout(timer); ws?.close() }
})

/** The Bot's page, live and throttled, while `on`. Keeps the last frame after `on` turns false (a finished run stays static). Never takes focus or sends input. */
export function useBrowserPeek(agentId: string, on: boolean): { frame?: Frame; state?: BrowserState } {
  const [frame, setFrame] = useState<Frame>()
  const [state, setState] = useState<BrowserState>()
  useEffect(() => {
    if (!on) return
    const put = throttle<Frame>(PEEK_FRAME_MS, setFrame)
    const off = hub.subscribe(agentId, (m) => { if (m.t === 'frame') put({ data: m.data, w: m.w, h: m.h }); else if (m.t === 'state') setState(m) })
    return () => { off(); put.cancel() }
  }, [agentId, on])
  return { frame, state }
}

/** Focus the Bot's browser tab on the Stage (opening the Browser tab when it has none). Read-only until the owner presses Take over there. */
export function showBotBrowser(botId: string): void {
  const s = stageGet()
  const hit = browserTabFor(s.items, botId, currentItem(s)?.id ?? null)
  if ('id' in hit) stageDispatch({ t: 'focus', id: hit.id }); else openItem(hit.open)
}
