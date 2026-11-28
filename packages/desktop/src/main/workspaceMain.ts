// Electron glue for the home/local choice (pure rules live in workspace.ts, the launch decision in server.ts).
import { app, dialog, type BrowserWindow } from 'electron'
import { stopDaemon } from './daemon'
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
      const win = getWindow()
      const opts = {
        type: 'warning' as const,
        message: "Can't reach your home server",
        detail: `${homeUrl} did not answer${when === 'running' ? ' and the app is still open' : ''}. You can work in a local workspace on this Mac instead. It has its own chats and settings, nothing in it is saved to your home server, and you can come back later.`,
        buttons: ['Work locally', 'Keep trying'],
        defaultId: 1, // the safe answer: no workspace change
        cancelId: 1,
      }
      const r = win && win.isVisible() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
      return r.response === 0 ? ('work-locally' as const) : ('keep-trying' as const)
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
