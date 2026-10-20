import { lstat, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { MAX_FILE_BYTES, type LocalAction, type LocalSettings, type RequestFrame, type ResponseFrame } from '@grokbot/protocol'
import { OUTSIDE, resolveScoped } from './paths.js'
import { decide } from './permission.js'
import { startShell } from './shell.js'

export type DaemonSettings = LocalSettings & { localRoot: string }
export interface ExecutorOpts {
  getSettings: () => DaemonSettings // called per request
  send: (f: ResponseFrame) => void
  shell?: string
}

const ACTION = { exec: 'run-command', read: 'read-file', ls: 'list-directory', upload: 'write-file' } as const satisfies Record<string, LocalAction>
const DEFAULT_TIMEOUT_SEC = 120
const MAX_TIMEOUT_SEC = 3600

export function createExecutor(o: ExecutorOpts) {
  const inflight = new Map<string, () => void>() // requestId -> cancel

  async function run(f: Exclude<RequestFrame, { type: 'cancel' }>, settings: DaemonSettings) {
    const id = f.requestId
    const fileError = (message: string) => o.send({ type: 'file_error', requestId: id, message })
    if (f.type === 'exec') {
      let cwd = settings.localRoot
      let note = ''
      if (f.cwd) {
        const ok = await stat(f.cwd).then((s) => s.isDirectory(), () => false)
        if (ok) cwd = f.cwd
        else note = `cwd ${f.cwd} does not exist; using ${settings.localRoot}\n`
      }
      const t = Number.isFinite(f.timeoutSec) && f.timeoutSec > 0 ? Math.min(f.timeoutSec, MAX_TIMEOUT_SEC) : DEFAULT_TIMEOUT_SEC
      const sh = startShell({
        command: f.command, cwd, timeoutSec: t, shell: o.shell,
        onStarted: () => {
          o.send({ type: 'control', requestId: id, event: 'started' })
          if (note) o.send({ type: 'client', requestId: id, stream: 'stderr', chunk: note })
        },
        onChunk: (stream, chunk) => o.send({ type: 'client', requestId: id, stream, chunk }),
      })
      inflight.set(id, sh.cancel)
      const r = await sh.done
      if (r.timedOut) o.send({ type: 'client', requestId: id, stream: 'stderr', chunk: `Command timed out after ${t}s\n` })
      o.send({ type: 'control', requestId: id, event: 'exit', exitCode: r.exitCode, signal: r.signal })
      return
    }
    try {
      const path = await resolveScoped(settings.localRoot, f.path)
      if (f.type === 'read') {
        const st = await stat(path)
        if (!st.isFile()) return fileError('Not a regular file')
        if (st.size > MAX_FILE_BYTES) return fileError('File exceeds the 100 MiB limit')
        o.send({ type: 'file', requestId: id, path, contentBase64: (await readFile(path)).toString('base64') })
      } else if (f.type === 'ls') {
        const names = await readdir(path, { withFileTypes: true })
        const entries = await Promise.all(names.map(async (d) => ({
          name: d.name,
          type: d.isDirectory() ? 'directory' : d.isSymbolicLink() ? 'symlink' : d.isFile() ? 'file' : 'other',
          size: await lstat(`${path}/${d.name}`).then((s) => s.size, () => 0),
        })))
        o.send({ type: 'file', requestId: id, path, entries })
      } else {
        if (Math.floor((f.contentBase64.length * 3) / 4) > MAX_FILE_BYTES) return fileError('File exceeds the 100 MiB limit')
        await mkdir(dirname(path), { recursive: true })
        await writeFile(path, Buffer.from(f.contentBase64, 'base64'))
        o.send({ type: 'file', requestId: id, path })
      }
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      fileError(err.message === OUTSIDE ? OUTSIDE : `${err.code ?? 'Error'}: ${err.message}`)
    }
  }

  return {
    get inflight() { return inflight.size },
    cancelAll() { for (const c of inflight.values()) c() },
    async handle(f: RequestFrame): Promise<void> {
      if (f.type === 'cancel') { inflight.get(f.requestId)?.(); return }
      const settings = o.getSettings()
      const d = decide(ACTION[f.type],f.authorizedBy, settings)
      if (!d.allow) { o.send({ type: 'refused', requestId: f.requestId, reason: d.reason }); return }
      if (inflight.has(f.requestId)) return // duplicate delivery
      inflight.set(f.requestId, () => {})
      try { await run(f, settings) } finally { inflight.delete(f.requestId) }
    },
  }
}
