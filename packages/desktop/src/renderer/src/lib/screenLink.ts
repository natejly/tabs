import { getConnection } from '../api'
import { bearerProtocol, displayWsUrl, paceQuality, retryDelay, winningView, type ViewSize } from './screen'

type RfbT = InstanceType<(typeof import('@novnc/novnc/lib/rfb.js'))['default']>
export type ScreenStatus = 'idle' | 'connecting' | 'live' | 'retrying' | 'failed'

export interface ScreenClaim {
  el: HTMLElement
  size: ViewSize
  /** False only while this view holds control. */
  viewOnly: boolean
  fit: boolean
  onStatus: (s: ScreenStatus) => void
  /** A JPEG data URL when this view is not the one holding the canvas; null when it is. */
  onSnap: (url: string | null) => void
  onControlLost: () => void
}

interface Session {
  host: HTMLDivElement
  rfb: RfbT | null
  claims: Set<ScreenClaim>
  attempt: number
  timer?: ReturnType<typeof setTimeout>
  snap?: ReturnType<typeof setInterval>
  status: ScreenStatus
  connecting: boolean
}

const sessions = new Map<string, Session>()

function session(id: string): Session {
  return sessions.get(id) ?? sessions.set(id, { host: Object.assign(document.createElement('div'), { className: 'screen-host' }), rfb: null, claims: new Set(), attempt: 0, status: 'idle', connecting: false }).get(id)!
}

function tell(s: Session, status: ScreenStatus): void {
  s.status = status
  for (const c of s.claims) c.onStatus(status)
}

/** Move the one canvas to the winning view and drop the frame rate when nobody is really looking. */
export function placeScreen(id: string): void {
  const s = sessions.get(id)
  if (!s || !s.claims.size) return
  const sizes = [...s.claims].map((c) => c.size)
  const win = winningView(sizes)!
  const holder = [...s.claims].find((c) => c.size === win)!
  if (s.host.parentElement !== holder.el) holder.el.appendChild(s.host)
  const slow = paceQuality(sizes, document.hidden) === 0
  if (s.rfb) {
    s.rfb.qualityLevel = slow ? 0 : 6
    s.rfb.scaleViewport = holder.size === 'thumb' ? true : holder.fit
    const control = [...s.claims].some((c) => !c.viewOnly)
    s.rfb.viewOnly = !control
    s.rfb.focusOnClick = control
  }
  for (const c of s.claims) c.onSnap(c === holder ? null : c.el.dataset.snap ?? null)
  // ponytail: qualityLevel is the slow gear. A real fps cap means patching noVNC's update requests.
  clearInterval(s.snap)
  if ([...s.claims].some((c) => c !== holder)) {
    const ms = slow ? 2000 : 1000
    s.snap = setInterval(() => snapshot(s, holder), ms)
  }
}

function snapshot(s: Session, holder: ScreenClaim): void {
  const canvas = s.host.querySelector('canvas')
  if (!canvas) return
  let url = ''
  try { url = canvas.toDataURL('image/jpeg', 0.5) } catch { return }
  for (const c of s.claims) {
    if (c === holder) continue
    c.el.dataset.snap = url
    c.onSnap(url)
  }
}

async function connect(id: string): Promise<void> {
  const s = sessions.get(id)
  if (!s || s.rfb || s.connecting || !s.claims.size) return
  s.connecting = true
  tell(s, 'connecting')
  try {
    const [{ default: RFB }, c] = await Promise.all([import('@novnc/novnc/lib/rfb.js'), getConnection()])
    if (!sessions.get(id) || !s.claims.size) return
    const r = new RFB(s.host, displayWsUrl(c.url, id), { wsProtocols: [bearerProtocol(c.token)] })
    r.clipViewport = false
    r.showDotCursor = true
    r.compressionLevel = 4
    r.addEventListener('connect', () => { s.attempt = 0; tell(s, 'live'); placeScreen(id) })
    r.addEventListener('disconnect', () => {
      if (s.rfb !== r) return
      s.rfb = null
      for (const claim of s.claims) if (!claim.viewOnly) claim.onControlLost()
      const wait = retryDelay(s.attempt++)
      if (wait === null || !s.claims.size) return tell(s, 'failed')
      tell(s, 'retrying')
      s.timer = setTimeout(() => void connect(id), wait)
    })
    s.rfb = r
    placeScreen(id)
  } catch {
    tell(s, 'failed')
  } finally { s.connecting = false }
}

function onVis(): void { for (const id of sessions.keys()) placeScreen(id) }
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis)

/** Join the Bot's single VNC connection. The returned function leaves it; the last one closes the socket. */
export function attachScreen(agentId: string, claim: ScreenClaim): () => void {
  const s = session(agentId)
  s.claims.add(claim)
  claim.onStatus(s.status)
  placeScreen(agentId)
  if (!s.rfb && s.status !== 'connecting') void connect(agentId)
  return () => {
    s.claims.delete(claim)
    if (s.claims.size) placeScreen(agentId)
    else {
      clearTimeout(s.timer)
      clearInterval(s.snap)
      s.rfb?.disconnect()
      s.rfb = null
      sessions.delete(agentId)
    }
  }
}

/** Control, fit or size changed on a claim that is already attached. */
export function refreshScreen(agentId: string): void { placeScreen(agentId) }

/** The panel's Retry button. Resets the backoff and opens the same socket again. */
export function retryScreen(agentId: string): void {
  const s = sessions.get(agentId)
  if (!s) return
  clearTimeout(s.timer)
  s.attempt = 0
  const r = s.rfb
  s.rfb = null // so the disconnect handler does not schedule its own retry
  r?.disconnect()
  s.connecting = false
  void connect(agentId)
}
