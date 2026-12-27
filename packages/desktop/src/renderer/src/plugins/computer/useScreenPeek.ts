import { useEffect, useState } from 'react'
import { api, ApiError } from '../../api'
import { useViewActive } from '../../components/KeepAlive'

/** How often a preview looks at the Bot's screen (and the New tab asks whether the computer is on). */
export const PEEK_MS = 5000
/** The server answers one peek a second per Bot: a page shown again right after it was hidden waits this out instead of asking too soon. */
const GAP_MS = 1200
const lastLook = new Map<string, number>()

export interface ScreenPeek { url: string; width: number; height: number }

/**
 * A small still of the Bot's screen for a preview while `on` (its computer is running), refreshed every PEEK_MS while the page and the window are showing.
 * One screenshot request per look (`?peek=1`, an empty answer when the screen is off): no VNC socket, so no input can reach the screen, and the server does not count it as use,
 * so it never starts the computer or holds off its idle stop. Null until a frame has decoded and whenever the screen is off or the look fails.
 * A page that is only hidden keeps its last frame, so coming back does not move what is under it. Frames are object URLs in memory, revoked when replaced and at the end.
 */
export function useScreenPeek(agentId: string | null, on: boolean): ScreenPeek | null {
  const [shot, setShot] = useState<(ScreenPeek & { id: string }) | null>(null)
  const viewActive = useViewActive()
  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url) }, [shot])
  useEffect(() => () => setShot(null), [agentId, on])
  useEffect(() => {
    if (!agentId || !on || !viewActive) return
    let dead = false, busy = false
    const look = async () => {
      if (busy || document.hidden || Date.now() - (lastLook.get(agentId) ?? 0) < GAP_MS) return
      busy = true
      lastLook.set(agentId, Date.now())
      let url: string | null = null
      try {
        url = await api.displayPeek(agentId)
        const img = new Image()
        if (url) { img.src = url; await img.decode() }
        if (dead) throw new Error('nobody is looking')
        setShot(url ? { id: agentId, url, width: img.naturalWidth, height: img.naturalHeight } : null) // null: the screen is off
      } catch (e) {
        if (url) URL.revokeObjectURL(url)
        // Too soon after another look: keep the frame we have. Anything else (a broken frame, the server is away): no preview.
        if (!dead && !(e instanceof ApiError && e.status === 429)) setShot(null)
      } finally { busy = false }
    }
    const first = setTimeout(() => void look(), Math.max(0, GAP_MS + 20 - (Date.now() - (lastLook.get(agentId) ?? 0))))
    const timer = setInterval(() => void look(), PEEK_MS)
    const vis = () => void look()
    document.addEventListener('visibilitychange', vis)
    return () => { dead = true; clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', vis) }
  }, [agentId, on, viewActive])
  return on && shot?.id === agentId ? shot : null
}
