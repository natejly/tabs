import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { redact } from '@boathouse/protocol/redact'
import electron from 'electron' // default import: named exports don't exist outside Electron (unit tests)

export interface CrashDeps {
  post(body: unknown): Promise<void>
  append(line: string): void | Promise<void>
  now(): number
}

const realDeps: CrashDeps = {
  async post(body) { // dynamic: server.ts imports this module, and unit tests can't load it
    const { serverToken, serverUrl } = await import('./server')
    const res = await fetch(`${serverUrl()}/api/errors`, { method: 'POST', headers: { authorization: `Bearer ${serverToken()}`, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
  },
  async append(line) {
    const { dataRoot } = await import('./paths')
    const logs = join(dataRoot(), 'logs')
    mkdirSync(logs, { recursive: true, mode: 0o700 })
    appendFileSync(join(logs, 'errors.jsonl'), line, { mode: 0o600 })
  },
  now: Date.now,
}

const seen = new Map<string, number>()

/** Best effort, never throws. Falls back to the server's errors.jsonl (same shape) when the server can't take the POST, so it shows after the next start. Same msg within 10 s is dropped. */
export async function reportCrash(source: 'main' | 'server-exit', msg: string, stack?: string, deps: CrashDeps = realDeps): Promise<void> {
  try {
    msg = redact(msg)
    if (stack) stack = redact(stack)
    const t = deps.now()
    if (t - (seen.get(msg) ?? 0) < 10_000) return
    seen.set(msg, t)
    try { await deps.post({ source, msg, ...(stack ? { stack } : {}) }) } catch {
      await deps.append(`${JSON.stringify({ ts: new Date(t).toISOString(), source, scope: 'client', msg, ...(stack ? { fields: { stack } } : {}) })}\n`)
    }
  } catch { /* nothing left to try */ }
}

const asError = (e: unknown) => (e instanceof Error ? e : new Error(typeof e === 'string' ? e : JSON.stringify(e)))

/** Dialog body: a fixed sentence, plus the stack only in Dev mode. */
export const crashDialogText = (err: Error, dev: boolean): string =>
  dev ? redact(err.stack ?? err.message) : 'Boathouse hit an unexpected error. It keeps running; if something looks wrong, quit and reopen it.'

let dialogShown = false
/** At most one dialog per run. Returns the text to show, or null when one was already shown. */
export function nextCrashDialog(err: Error, dev: boolean): string | null {
  if (dialogShown) return null
  dialogShown = true
  return crashDialogText(err, dev)
}
export const resetCrashDialogForTest = (): void => { dialogShown = false }

/** Report only: Electron's default uncaughtException dialog is replaced once a listener exists, so the dialog is shown here too. */
export function installCrashReporting(): void {
  process.on('uncaughtException', (e) => {
    const err = asError(e)
    void reportCrash('main', `uncaughtException: ${err.message}`, err.stack)
    void import('./local-settings').then(({ getDevMode }) => getDevMode(), () => false).then((dev) => {
      const text = nextCrashDialog(err, dev)
      if (text) electron.dialog.showErrorBox('Boathouse hit an error', text)
    })
  })
  process.on('unhandledRejection', (e) => {
    const err = asError(e)
    void reportCrash('main', `unhandledRejection: ${err.message}`, err.stack)
  })
  electron.app.on('child-process-gone', (_e, d) => void reportCrash('main', `child-process-gone: ${d.type} ${d.reason} exit ${d.exitCode}`))
  electron.app.on('browser-window-created', (_e, win) => {
    win.webContents.on('render-process-gone', (_ev, d) => void reportCrash('main', `render-process-gone: ${d.reason} exit ${d.exitCode}`))
  })
}

/** From the server child's exit handler; clean exits and our own shutdown are not crashes. */
export function reportServerExit(code: number | null, signal?: string | null, quitting = false): void {
  if (quitting || (code === 0 && !signal)) return
  void reportCrash('server-exit', `server exited (code ${code ?? 'null'}${signal ? `, signal ${signal}` : ''})`)
}
