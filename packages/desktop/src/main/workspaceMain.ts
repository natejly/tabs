// Electron glue for the home/local choice (pure rules live in workspace.ts, the launch decision in server.ts).
import { app, dialog, powerMonitor, type BrowserWindow } from 'electron'
import { stopDaemon, syncDaemonServers } from './daemon'
import { fallbackChoices } from './backends'
import { getBackendState, removeBackend, setActiveBackend } from './local-settings'
import { homeAnswers, probeHome, remoteServer, runsOnHome, serverGone, setUnreachablePrompt, workspace } from './server'
import { isUnauthorized, onUnauthorizedChange, setUnauthorized, shouldShowOutage, type ProbeReason } from './probe'
import { lifecycle } from './state'
import { HEALTHY_BEAT_MS, WATCH_OK, relaunchArgs, tryHome, watchStep, type Watch } from './workspace'

/** The server connection is fixed for a run, so switching either way is a relaunch. The remote setting is left alone. */
export function relaunchInto(target: 'home' | 'local'): void {
  lifecycle.isQuitting = true // stops the daemon's respawn and lets the window close
  stopDaemon(true) // dev's detached daemon would otherwise keep talking to the server we are leaving
  app.relaunch({ args: relaunchArgs(process.argv.slice(1), target) })
  app.quit()
}

/** Starts the app again as it runs now, for a change that only a new server applies (which data folder it opens). The owner may still call it off (Bots running), so the rest is up to `finishRestart`. */
export function relaunchHere(): void {
  lifecycle.restarting = true
  app.quit()
}
/** will-quit of such a restart: waits for this app's server to be gone, since a new launch that finds it still closing would use it. */
export function finishRestart(e: { preventDefault(): void }): void {
  e.preventDefault()
  app.relaunch({ args: relaunchArgs(process.argv.slice(1), workspace().fallback ? 'local' : 'home') })
  void serverGone().finally(() => app.exit(0))
}

/** Makes `id` the active backend and relaunches onto it. relaunchInto stops the daemon first, so the new run's daemon mints a credential against the new server and no command reaches the old one. */
export function switchBackend(id: string): { ok: boolean; error?: string } {
  if (!setActiveBackend(id)) return { ok: false, error: 'That backend is not in the list.' }
  relaunchInto('home') // 'home' = no --workspace=local flag: the active backend decides
  return { ok: true }
}

/** Removes a remote backend. Removing the active one makes local active, so the app relaunches onto it. */
export function removeBackendAndSwitch(id: string): { ok: boolean; error?: string } {
  const wasActive = getBackendState().activeId === id
  if (!removeBackend(id)) return { ok: false, error: 'That backend cannot be removed.' }
  if (wasActive) relaunchInto('home')
  else void syncDaemonServers().catch(() => {}) // the daemon leaves that server
  return { ok: true }
}

/** "Try home again" (the banner): relaunch into home only if home answers now. */
export function tryHomeAgain(): Promise<{ ok: boolean; error?: string }> {
  const home = workspace().homeUrl
  if (!home) return Promise.resolve({ ok: false, error: 'No home server is set up.' })
  return tryHome(() => homeAnswers(home), () => relaunchInto('home'))
}

export function installWorkspace(getWindow: () => BrowserWindow | null): void {
  let open = false
  const ask = async (homeUrl: string, when: 'launch') => {
    if (open) return 'keep-trying' as const
    open = true
    console.warn(`[desktop] home server ${homeUrl} unreachable (${when}): asking`)
    try {
      // Dev-only scripted answer so a throwaway run can be driven without clicking a native dialog.
      const scripted = app.isPackaged ? undefined : process.env.BOATHOUSE_UNREACHABLE_CHOICE
      if (scripted === 'work-locally' || scripted === 'keep-trying') return scripted
      const { backends, activeId } = getBackendState()
      const others = backends.filter((b) => b.kind === 'remote' && b.id !== activeId)
      const online = Object.fromEntries(await Promise.all(others.map(async (b) => [b.id, await homeAnswers(b.url, 1500)] as const)))
      const offer = fallbackChoices(backends, activeId, online).slice(0, 3) // online first; a native box has room for a few buttons
      const buttons = ['Use local', ...offer.map((b) => `${b.name}${online[b.id] ? '' : ' (offline)'}`), 'Keep trying']
      const opts = {
        type: 'warning' as const,
        message: `Can't reach ${backendName(homeUrl)}`,
        detail: 'Use local to keep working on this computer; local chats stay separate.',
        buttons,
        defaultId: 0, // Use local
        cancelId: buttons.length - 1,
      }
      const win = getWindow()
      const r = win && win.isVisible() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      if (r.response === 0) return 'work-locally' as const
      if (r.response <= offer.length) { setTimeout(() => switchBackend(offer[r.response - 1]!.id), 0); return 'keep-trying' as const } // switching relaunches; this run stays undecided until then
      return 'keep-trying' as const
    } finally { open = false }
  }
  setUnreachablePrompt(ask)

  // Home dropped while running: never a modal. Banner at once; retry on an exponential ladder; only the owner's click changes anything.
  let watch: Watch = WATCH_OK
  let timer: NodeJS.Timeout | undefined
  const tell = (v: { name: string; retryAt: number; others: boolean; reason?: ProbeReason } | null) => { const w = getWindow(); if (w && !w.isDestroyed()) w.webContents.send('workspace:reconnect', v) }
  const beat = async () => {
    clearTimeout(timer)
    const home = remoteServer()
    if (!home || !runsOnHome() || lifecycle.isQuitting) { timer = setTimeout(() => void beat(), HEALTHY_BEAT_MS); return }
    const res = await probeHome(home.url, { auth: true }) // authenticated route: /health alone stays OK for a revoked token
    const reason = res.reason ?? (isUnauthorized() ? 'unauthorized' : undefined) // the event stream may know about a 401 the probe did not see
    if (res.ok) setUnauthorized(false) // the token works: a 401 seen earlier is stale
    if (res.reason === 'unauthorized') setUnauthorized(true)
    const ok = res.ok
    const r = watchStep(watch, ok, Date.now())
    watch = r.watch
    tell(ok || !shouldShowOutage(r.watch.attempt, reason) ? null : { name: backendName(home.url), retryAt: Date.now() + r.delayMs, others: getBackendState().backends.some((b) => b.kind === 'remote' && b.url !== home.url), reason })
    timer = setTimeout(() => void beat(), r.delayMs)
  }
  retryNow = () => void beat()
  onUnauthorizedChange((on) => { if (on) void beat() }) // the event stream got a 401: say so now, not at the next beat
  powerMonitor.on('resume', () => void beat()) // after sleep the old answer is stale
  timer = setTimeout(() => void beat(), HEALTHY_BEAT_MS)
  timer.unref()
}

/** Banner "Retry now": probe at once (the ladder keeps its place until an OK resets it). Set by installWorkspace. */
let retryNow: () => void = () => {}
export const retryHomeNow = (): void => retryNow()

/** The backend's name for copy, never its URL. */
const backendName = (url: string): string => getBackendState().backends.find((b) => b.url === url)?.name ?? 'your home server'
