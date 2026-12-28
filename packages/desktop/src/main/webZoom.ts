import { webContents, type WebContents } from 'electron'
import { dataFile } from './paths'
import { readJsonObject, writeFileAtomic } from './jsonFile'
import { checkedToken, serverUrl } from './server'
import { levelPercent, percentLevel, stepPercent, zoomedLevel } from '../shared/webZoom'

/** Page zoom of an owner's Browser tab: Chrome's steps, one level per site (kept in web-zoom.json, across restarts), the Settings default for the rest, Ctrl/⌘ + wheel, and the percent the address bar shows. A Bot's tab zooms but is never saved. */
const file = (): string => dataFile('web-zoom.json')
let saved: { file: string; levels: Record<string, number> } | null = null // read once per data folder: which one is in use can still change while the server starts
function levels(): Record<string, number> {
  const f = file()
  if (saved?.file !== f) saved = { file: f, levels: readJsonObject<Record<string, number>>(f) as Record<string, number> }
  return saved.levels
}
let writeTimer: ReturnType<typeof setTimeout> | null = null
const flush = (): void => { writeTimer = null; try { writeFileAtomic(file(), JSON.stringify(levels())) } catch { /* the level just is not kept */ } }

/** The Settings default (percent -> level), cached for a few seconds; 100% when the server cannot be asked. */
let def = { level: 0, at: 0 }
async function defaultLevel(): Promise<number> {
  if (Date.now() - def.at < 5000) return def.level
  def.at = Date.now()
  try {
    const p = ((await (await fetch(`${serverUrl()}/api/settings`, { headers: { authorization: `Bearer ${await checkedToken()}` }, signal: AbortSignal.timeout(3000) })).json()) as { browserZoom?: number }).browserZoom
    def.level = typeof p === 'number' ? percentLevel(p) : 0
  } catch { /* keep the last */ }
  return def.level
}

export const siteHost = (url: string): string | null => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname : null } catch { return null } }
const same = (a: number, b: number): boolean => levelPercent(a) === levelPercent(b)

function tell(wc: WebContents, level: number, dflt: number): void {
  const host = wc.hostWebContents
  if (host && !host.isDestroyed()) host.send('web:zoom', { guestId: wc.id, percent: levelPercent(level), def: levelPercent(dflt) })
}

/** Zoom to `level` and, on an owner's tab, remember it for this site (the default level forgets the site). */
async function setLevel(wc: WebContents, level: number, bot: boolean): Promise<void> {
  if (wc.isDestroyed()) return
  wc.setZoomLevel(level)
  const dflt = await defaultLevel(), host = siteHost(wc.getURL())
  if (!bot && host) {
    if (same(level, dflt)) delete levels()[host]; else levels()[host] = level
    if (!writeTimer) writeTimer = setTimeout(flush, 400)
  }
  tell(wc, level, dflt)
  if (!bot && host) for (const o of owners) { // the same site open in another window (a pop-out) follows, as Chrome's per-site zoom does
    if (o === wc || o.isDestroyed()) continue
    if (siteHost(o.getURL()) === host && !same(o.getZoomLevel(), level)) { o.setZoomLevel(level); tell(o, level, dflt) }
  }
}

/** On a navigation: the site's saved level, else the default. */
async function restore(wc: WebContents, bot: boolean): Promise<void> {
  const dflt = await defaultLevel(), host = siteHost(wc.getURL())
  if (wc.isDestroyed()) return
  const level = !bot && host && levels()[host] !== undefined ? levels()[host]! : dflt
  if (!same(wc.getZoomLevel(), level)) wc.setZoomLevel(level)
  tell(wc, level, dflt)
}

const bots = new WeakSet<WebContents>()
const owners = new Set<WebContents>() // an owner's tabs in every window: they share one level per site
export function installWebZoom(wc: WebContents, bot: boolean): void {
  if (bot) bots.add(wc)
  else { owners.add(wc); wc.once('destroyed', () => owners.delete(wc)) }
  wc.setVisualZoomLevelLimits(1, 3).catch(() => undefined) // trackpad pinch magnifies the page like Chrome's
  wc.on('before-input-event', (e, input) => { // ⌘= ⌘+ ⌘- ⌘0 zoom the page, not the app (a popup too)
    if (input.type !== 'keyDown' || !(process.platform === 'darwin' ? input.meta : input.control) || input.alt) return
    void defaultLevel().then((d) => {
      const z = zoomedLevel(input.key, wc.getZoomLevel(), d)
      if (z !== null) void setLevel(wc, z, bot)
    })
    if (zoomedLevel(input.key, 0) !== null) e.preventDefault()
  })
  wc.on('zoom-changed', (_e, dir) => { void setLevel(wc, percentLevel(stepPercent(levelPercent(wc.getZoomLevel()), dir === 'in' ? 1 : -1)), bot) }) // Ctrl/⌘ + wheel
  wc.on('did-navigate', () => { void restore(wc, bot) })
  wc.on('dom-ready', () => { void restore(wc, bot) })
}

/** The address-bar chip and the menus: step, or back to the default. */
export async function webZoom(guestId: number, op: string): Promise<void> {
  const wc = Number.isInteger(guestId) ? webContents.fromId(guestId) : undefined
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') return
  const d = await defaultLevel()
  const z = op === 'in' ? zoomedLevel('=', wc.getZoomLevel()) : op === 'out' ? zoomedLevel('-', wc.getZoomLevel()) : op === 'reset' ? d : null
  if (z !== null) await setLevel(wc, z, bots.has(wc))
}
