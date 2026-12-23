import { useEffect, useState } from 'react'
import { api, ApiError } from '../../api'

/** How often a preview looks at the Bot's screen (and the New tab asks whether the computer is on). */
export const PEEK_MS = 5000
/** The server answers one peek a second per Bot: a page shown again right after it was hidden waits this out instead of asking too soon. */
const GAP_MS = 1200
const lastLook = new Map<string, number>()

export interface ScreenPeek { url: string; width: number; height: number }

/**
 * A small still of the Bot's screen for a preview, refreshed every PEEK_MS while `on` and the window is visible.
 * One screenshot request per look (`?peek=1`, an empty answer when the screen is off): no VNC socket, so no input can reach the screen, and the server does not count it as use,
 * so it never starts the computer or holds off its idle stop. Null until a frame has decoded and whenever the screen is off or the look fails.
 * The frame is an object URL in memory only, revoked when replaced and when `on` ends.
 */
export function useScreenPeek(agentId: string | null, on: boolean): ScreenPeek | null {
  const [shot, setShot] = useState<(ScreenPeek & { id: string }) | null>(null)
  useEffect(() => {
    if (!agentId || !on) return
    let dead = false, busy = false, last: string | undefined
    const show = (next?: ScreenPeek) => {
      if (last) URL.revokeObjectURL(last)
      last = next?.url
      setShot(next ? { ...next, id: agentId } : null)
    }
    const look = async () => {
      if (busy || document.hidden || Date.now() - (lastLook.get(agentId) ?? 0) < GAP_MS) return
      busy = true
      lastLook.set(agentId, Date.now())
      let url: string | null | undefined
      try {
        url = await api.displayPeek(agentId)
        if (!url) { if (!dead) show(); return } // the screen is off
        const img = new Image()
        img.src = url
        await img.decode()
        if (dead || !img.naturalWidth) throw new Error('no frame')
        show({ url, width: img.naturalWidth, height: img.naturalHeight })
      } catch (e) {
        if (url) URL.revokeObjectURL(url)
        // Too soon after another look: keep the frame we have. Anything else (a broken frame, the server is away): no preview.
        if (!dead && !(e instanceof ApiError && e.status === 429)) show()
      } finally { busy = false }
    }
    const first = setTimeout(() => void look(), Math.max(0, GAP_MS + 20 - (Date.now() - (lastLook.get(agentId) ?? 0))))
    const timer = setInterval(() => void look(), PEEK_MS)
    const vis = () => void look()
    document.addEventListener('visibilitychange', vis)
    return () => { dead = true; clearTimeout(first); clearInterval(timer); document.removeEventListener('visibilitychange', vis); show() }
  }, [agentId, on])
  return on && shot && shot.id === agentId ? shot : null
}
