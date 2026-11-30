// Electron glue for the home/local choice (pure rules live in workspace.ts, the launch decision in server.ts).
import { app, dialog, type BrowserWindow } from 'electron'
import { stopDaemon } from './daemon'
import { fallbackChoices } from './backends'
import { getBackendState, removeBackend, setActiveBackend } from './local-settings'
import { homeAnswers, remoteServer, runsOnHome, setUnreachablePrompt, workspace } from './server'
import { lifecycle } from './state'
import { nextDrop, relaunchArgs, tryHome } from './workspace'

/** The server connection is fixed for a run, so switching either way is a relaunch. The remote setting is left alone. */
export function relaunchInto(target: 'home' | 'local'): void {
  lifecycle.isQuitting = true // stops the daemon's respawn and lets the window close
  stopDaemon(true) // dev's detached daemon would otherwise keep talking to the server we are leaving
  app.relaunch({ args: relaunchArgs(process.argv.slice(1), target) })
  app.quit()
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
  const ask = async (homeUrl: string, when: 'launch' | 'running') => {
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
      const buttons = [...offer.map((b) => `${b.name}${online[b.id] ? '' : ' (offline)'}`), 'Work locally', 'Keep trying']
      const opts = {
        type: 'warning' as const,
        message: "Can't reach your home server",
        detail: `${homeUrl} did not answer${when === 'running' ? ' and the app is still open' : ''}. You can switch to another backend, or work in a local workspace on this Mac. The local workspace has its own chats and settings, nothing in it is saved to your home server, and you can come back later.`,
        buttons,
        defaultId: buttons.length - 1, // the safe answer: no workspace change
        cancelId: buttons.length - 1,
      }
      const win = getWindow()
      const r = win && win.isVisible() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      if (r.response < offer.length) { setTimeout(() => switchBackend(offer[r.response]!.id), 0); return 'keep-trying' as const } // switching relaunches; this run stays undecided until then
      return r.response === offer.length ? ('work-locally' as const) : ('keep-trying' as const)
    } finally { open = false }
  }
  setUnreachablePrompt(ask)

  // Home dropped while running: same message and choice. Only a run connected to home watches it.
  let failSince: number | null = null
  const timer = setInterval(() => {
    const home = remoteServer()
    if (!home || !runsOnHome() || lifecycle.isQuitting) return
    void homeAnswers(home.url).then(async (ok) => {
      const d = nextDrop(failSince, ok, Date.now())
      failSince = d.failSince
      if (!d.dropped) return
      failSince = Date.now() // "Keep trying": ask again only after another full wait
      if ((await ask(home.url, 'running')) === 'work-locally') relaunchInto('local')
    })
  }, 5000)
  timer.unref()
}
