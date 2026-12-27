import { useEffect, useState } from 'react'
import { api, ApiError } from '../../api'
import { useViewActive } from '../../components/KeepAlive'
import { onWindowShown, windowShown } from '../../lib/windowShown'

/** How often a preview looks at the Bot's screen (and the New tab asks whether the computer is on). */
export const PEEK_MS = 5000
/** The server answers one peek a second per Bot, whichever window asks: a page opened or shown again right after another's look waits this out instead of asking too soon. Counted from the answer: a look can queue for a second or two before the server handles it. */
const GAP_MS = 1200
const lastLook = new Map<string, number>()
/** Bots with a look on its way, a closed page's included. */
const looking = new Set<string>()

interface Shape { width: number; height: number }
/** `url` null: the picture is on its way and this is the room it will take. */
export interface ScreenPeek extends Shape { url: string | null }
/** What the last look at a Bot's screen found: the picture's shape, or null for no picture. No entry: nobody has looked since its computer came on. */
const lastShape = new Map<string, Shape | null>()
/** The room a first picture gets: the shape of a Bot's screen. */
const SCREEN: Shape = { width: 480, height: 300 }

/**
 * A small still of the Bot's screen for a preview while `on` (its computer is running), refreshed every PEEK_MS while the page and the window are showing. `known` false: `on` is only what another page last saw, so nothing is asked yet.
 * One screenshot request per look (`?peek=1`, an empty answer when the screen is off): no VNC socket, so no input can reach the screen, and the server does not count it as use,
 * so it never starts the computer or holds off its idle stop. Null when there is no picture: the screen is off, or two looks in a row failed.
 * Nothing under the picture should move, so its room is held until the first look answers, one failed look keeps the last frame, and so does a page that is only hidden. Frames are object URLs in memory, revoked when replaced and at the end.
 */
export function useScreenPeek(agentId: string | null, on: boolean, known = true): ScreenPeek | null {
  const [seen, setSeen] = useState<{ id: string; pic: (Shape & { url: string }) | null } | null>(null) // null: no answer yet
  const viewActive = useViewActive()
  const none = (id: string) => setSeen((s) => (s?.id === id && !s.pic ? s : { id, pic: null }))
  useEffect(() => () => { if (seen?.pic) URL.revokeObjectURL(seen.pic.url) }, [seen])
  useEffect(() => () => setSeen(null), [agentId])
  // Off: no picture, and none expected the moment it comes on under this page (its screen takes a while). A page opened after that starts with the room held again.
  useEffect(() => { if (agentId && known && !on) { lastShape.delete(agentId); none(agentId) } }, [agentId, on, known])
  useEffect(() => {
    if (!agentId || !on || !known || !viewActive) return
    let dead = false, busy = false, failed = 0, timer: ReturnType<typeof setTimeout> | undefined
    const next = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => { next(PEEK_MS); void look() }, ms) }
    const look = async () => {
      if (busy || !windowShown()) return
      const wait = looking.has(agentId) ? GAP_MS : GAP_MS - (Date.now() - (lastLook.get(agentId) ?? 0))
      if (wait > 0) return next(wait + 20) // too soon: not a whole PEEK_MS more
      busy = true
      looking.add(agentId)
      let url: string | null = null
      try {
        url = await api.displayPeek(agentId)
        const img = new Image()
        if (url) { img.src = url; await img.decode() }
        if (dead) throw new Error('nobody is looking')
        failed = 0
        const shape = url ? { width: img.naturalWidth, height: img.naturalHeight } : null
        lastShape.set(agentId, shape)
        if (url && shape) setSeen({ id: agentId, pic: { url, ...shape } })
        else none(agentId) // the screen is off
      } catch (e) {
        if (url) URL.revokeObjectURL(url)
        if (dead) return
        // Another window looked just before: keep what we have and look again soon. The random part moves this window's clock away from the other's: staying within a second of it, this one would be refused every time.
        if (e instanceof ApiError && e.status === 429) next(GAP_MS * (1 + Math.random()) + 20)
        // Anything else (a broken frame, the server is away): the second in a row ends the preview.
        else if (++failed > 1) { lastShape.set(agentId, null); none(agentId) }
      } finally { busy = false; looking.delete(agentId); lastLook.set(agentId, Date.now()) }
    }
    next(Math.max(0, GAP_MS + 20 - (Date.now() - (lastLook.get(agentId) ?? 0))))
    const off = onWindowShown(() => void look())
    return () => { dead = true; clearTimeout(timer); off() }
  }, [agentId, on, known, viewActive])
  if (!agentId || !on) return null
  if (seen?.id === agentId) return seen.pic
  const shape = lastShape.get(agentId)
  return shape === null ? null : { url: null, ...(shape ?? SCREEN) }
}
