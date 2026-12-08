import type { WebContents } from 'electron'
import { autofillPlan } from './autofillLogic'
import { CLEAR_FILLED_SCRIPT, FOCUS_PROBE_SCRIPT, loginInfo, type OwnerLogin } from './chromeOwnerLogic'

/**
 * Autofill for the owner's Browser tab, driven from main. On each page load it works out (autofillPlan) whether to fill one saved account, or just watch for a focused
 * sign-in field so the renderer can show an account picker under it. The page is never asked anything it can see: the probe and the fill run in an isolated world and
 * return numbers or a status word. Nothing here holds a password: filling goes through deps.fill, and the picker gets site and username only.
 */
export interface AutofillDeps {
  enabled(): boolean
  logins(): OwnerLogin[]
  /** The owner's Browser-tab page for this id; null for a Bot's tab, a handed tab, or a page of another session (HTML files). */
  guest(id: number): WebContents | null
  /** One automatic fill (no click). Returns the status word of the fill script. */
  fill(wc: WebContents, l: OwnerLogin): Promise<string>
  run(wc: WebContents, code: string): Promise<unknown>
  /** Resolves once the saved logins are loaded (called only for an owner page, so nothing else touches the Keychain). */
  ready?(): Promise<void>
}

const TICK_MS = 400
const RETRY_MS = [0, 700, 2_000] // a login form often renders a moment after load
interface Watch { timer: NodeJS.Timeout; busy: boolean; last: string; url: string }
const watches = new Map<number, Watch>()

const tell = (wc: WebContents, field: unknown, accounts: OwnerLogin[]): void => {
  const host = (wc as unknown as { hostWebContents?: WebContents }).hostWebContents
  if (host && !host.isDestroyed()) host.send('chromeOwner:afFocus', { guestId: wc.id, field, accounts: accounts.map(loginInfo) })
}
/** Page px to the px the host draws in (the page's zoom factor). */
const scaled = (f: unknown, z: number): unknown => { const r = f as { x: number; y: number; w: number; h: number } | null; return r ? { x: r.x * z, y: r.y * z, w: r.w * z, h: r.h * z } : null }
const stop = (wc: WebContents, hide = true): void => {
  const w = watches.get(wc.id)
  if (w) { clearInterval(w.timer); watches.delete(wc.id); if (hide && w.last !== 'null') { try { tell(wc, null, []) } catch { /* gone */ } } }
}

async function start(wc: WebContents, d: AutofillDeps): Promise<void> {
  stop(wc)
  const g = d.guest(wc.id)
  if (!g) return
  await d.ready?.()
  const url = g.getURL()
  const plan = autofillPlan(d.logins(), url, d.enabled())
  if (plan.mode === 'none') return
  const alive = (): boolean => !wc.isDestroyed() && d.guest(wc.id) !== null && wc.getURL() === url && autofillPlan(d.logins(), url, d.enabled()).mode !== 'none'
  const watch: Watch = { url, busy: false, last: 'null', timer: setInterval(() => void tick(), TICK_MS) }
  watches.set(wc.id, watch)
  const tick = async (): Promise<void> => {
    if (watch.busy) return
    watch.busy = true
    try {
      if (!alive()) { stop(wc); return }
      const field = await d.run(wc, FOCUS_PROBE_SCRIPT)
      const key = JSON.stringify(field ?? null)
      if (key !== watch.last) { watch.last = key; if (watches.get(wc.id) === watch) tell(wc, scaled(field, wc.getZoomFactor() || 1), plan.accounts) }
    } catch { /* the page went away mid-probe */ } finally { watch.busy = false }
  }
  if (plan.mode !== 'auto') return
  for (const ms of RETRY_MS) {
    if (ms) await new Promise((r) => setTimeout(r, ms))
    if (watches.get(wc.id) !== watch || !alive()) return
    try { if ((await d.fill(wc, plan.accounts[0]!)) !== 'none') return } catch { return }
  }
}

/** Hooks one webview: every top-level load or in-page navigation re-plans; leaving the page hides the picker. */
export function attachAutofill(wc: WebContents, d: AutofillDeps): void {
  const again = (): void => { void start(wc, d).catch(() => {}) }
  wc.on('did-finish-load', again)
  wc.on('did-navigate-in-page', (_e, _u, isMain) => { if (isMain) again() })
  wc.on('did-start-navigation', (_e, _u, inPlace, isMain) => { if (isMain && !inPlace) stop(wc) })
  wc.once('destroyed', () => stop(wc, false))
}

/** A page is handed to a Bot: stop watching and empty anything autofill put in it before the Bot can read the page. */
export async function handedOver(wc: WebContents | undefined, d: Pick<AutofillDeps, 'run'>): Promise<void> {
  if (!wc || wc.isDestroyed()) return
  stop(wc)
  try { await d.run(wc, CLEAR_FILLED_SCRIPT) } catch { /* nothing to clear */ }
}
