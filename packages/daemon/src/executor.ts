import { existsSync } from 'node:fs'
import { chmod, lstat, mkdir, open, readdir, readFile, realpath, rename, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { MAX_FILE_BYTES, SPAWN_UNKNOWN, TRANSFER_CHUNK_BYTES, type LocalAction, type LocalSettings, type RequestFrame, type ResponseFrame } from '@tabs/protocol'
import type { AuditFn } from './audit.js'
import { DENIED_PATH, commandDenial, deniedPath, type DenyCtx } from './deny.js'
import { ChromeRefused, createChrome, type Chrome } from './chrome.js'
import { sharedCua, type Cua } from './cua.js'
import { plan as desktopPlan, READ_OPS, runFrame } from './desktop.js'
import { createImsg, type Imsg } from './imsg.js'
import { createJournal, type Journal } from './journal.js'
import { writeAtomic } from './state.js'
import { dataRoot } from './settings.js'
import { createUndo } from './undo.js'
import { createTransfers, validTransferId, type Transfers } from './transfer.js'
import { OUTSIDE, resolveScoped } from './paths.js'
import { decide } from './permission.js'
import { startShell } from './shell.js'
import { resolveCommand, startSpawn, type Spawned } from './spawn.js'
import { urlKey } from './servers.js'
import type { SpawnGuard } from './spawnreg.js'
import { supervisionAvailable, type SupervisorHost } from './supervisor.js'

export type DaemonSettings = LocalSettings & { localRoot: string; /** The owner's name for this computer, from the server; used in refusals. */ machineName?: string }
export interface ExecutorOpts {
  getSettings: () => DaemonSettings // called per request
  send: (f: ResponseFrame) => void
  shell?: string
  hasZsh?: () => boolean // injectable for tests
  audit?: AuditFn
  deny?: DenyCtx // injectable home/data root for tests
  imsg?: Imsg // injectable for tests
  chrome?: Chrome // injectable for tests
  cua?: Cua // injectable for tests: the real one launches the helper app
  undoRoot?: string // before-images of overwritten files; default <data root>/undo
  /** Executed-request journal (never rerun a redelivered side effect). Default: a file under journalRoot, else beside undoRoot, else the data root. null = off (tests). */
  journal?: Journal | null
  journalRoot?: string
  /** Chunked-upload assembler (tests inject a short TTL). */
  transfers?: Transfers
  /** Spawn registry + watchdog: children are recorded before exec and killed if this daemon dies without cleanup. Unset in tests. */
  spawnGuard?: SpawnGuard
  /** This computer's own Tabs server mints a one-time code-scoped pairing code (unset: no server here, so there is nothing to link). */
  /** Runs coding sessions' `claude` under their own supervisors so they outlive this daemon (unset: they are plain children, killed with it). */
  supervisor?: SupervisorHost
  /** The server this executor serves, by its addresses: a supervised spawn is filed under the first, and a restarted daemon hands back what is filed under any (the address in use changes between runs). */
  serverUrls?: readonly string[]
  /** The app's entry for that server ('local': this computer's own): who may keep running things here is decided by it. */
  serverId?: string
  linkOffer?: () => Promise<{ port: number; addrs: string[]; code: string }>
}
/** Said when a redelivered frame was picked up by a daemon that died before it finished. */
export const RESTARTED = 'The computer\'s Tabs helper restarted while running this; the outcome is unknown, so it was not run again'
export const ALREADY_RAN = 'This already ran on this computer and its result is too large to send again'
/** Types that change something: a redelivery must never rerun them. read/ls/chrome/desktop reads/imsg reads are safe to repeat. */
const sideEffect = (f: RequestFrame): boolean =>
  f.type === 'exec' || f.type === 'spawn' || f.type === 'upload' || f.type === 'restore' || (f.type === 'imsg' && f.op === 'send') || (f.type === 'desktop' && !READ_OPS.has(f.op))
const isTerminalResp = (f: ResponseFrame) => f.type !== 'client' && !(f.type === 'control' && (f.event === 'started' || f.event === 'drain'))
export const HALTED = 'Tabs is stopped on this computer'
const HALT_CHECK_MS = 1000

const ACTION = { exec: 'run-command', read: 'read-file', ls: 'list-directory', upload: 'write-file', upload_chunk: 'write-file', transfer_status: 'write-file', read_chunk: 'read-file', restore: 'write-file', spawn: 'run-command', imsg: 'read-messages', desktop: 'act-desktop' } as const satisfies Record<string, LocalAction>
/** imsg frames map per op: only `send` is the send-message action. */
type Plain = Exclude<RequestFrame, { type: 'cancel' | 'spawn_ctl' | 'chrome_origins' | 'chrome_cookies' | 'link_offer' }>
const actionOf = (f: Plain): LocalAction => (f.type === 'imsg' && f.op === 'send' ? 'send-message' : f.type === 'desktop' && READ_OPS.has(f.op) ? 'read-desktop' : ACTION[f.type])
const DEFAULT_TIMEOUT_SEC = 120
const MAX_TIMEOUT_SEC = 3600

export function createExecutor(o: ExecutorOpts) {
  const inflight = new Map<string, () => void>() // requestId -> cancel
  let over: 'left' | 'stopped' | undefined // this connection was let go or stopped: a spawn that finishes starting (or being adopted) after that must not be kept here
  let link = true
  const spawns = new Map<string, Spawned>() // live `spawn` frames by requestId (spawn_ctl's spawnId)
  const early = new Map<string, Extract<RequestFrame, { type: 'spawn_ctl' }>[]>() // spawn_ctl that arrives while its spawn is still resolving the command (frames run concurrently)
  const audit: AuditFn = o.audit ?? (() => {})
  const imsg = o.imsg ?? createImsg()
  const cua = o.cua ?? sharedCua()
  const chrome = o.chrome ?? createChrome()
  const bytes = new Map<string, number>()
  const journal = o.journal === null ? null : (o.journal ?? createJournal(o.journalRoot ?? (o.undoRoot ? dirname(o.undoRoot) : dataRoot())))
  const journaled = new Set<string>() // ids begun by this process, closed by their terminal frame
  const undo = createUndo(o.undoRoot ?? join(dataRoot(), 'undo'))
  try { undo.prune() } catch { /* best effort */ }
  const transfers: Transfers = o.transfers ?? createTransfers()
  const finished = new Map<string, ResponseFrame>() // transferId -> its `file` result: a resent last chunk (lost ack) gets the same answer
  setInterval(() => { void transfers.sweep() }, 60_000).unref()
  const cancelAll = () => { for (const c of inflight.values()) c() }
  // every outgoing frame is audited by size only; terminal frames close the request's audit trail
  const send = (f: ResponseFrame) => {
    const id = (f as { requestId: string }).requestId
    if (f.type === 'client') bytes.set(id, (bytes.get(id) ?? 0) + Buffer.byteLength(f.chunk))
    else if (f.type === 'file') bytes.set(id, (bytes.get(id) ?? 0) + (f.contentBase64?.length ?? 0))
    else if (f.type === 'refused') audit({ ev: 'refused', requestId: id, reason: f.reason })
    else if (f.type === 'file_error') audit({ ev: 'file_error', requestId: id, message: f.message })
    if (f.type === 'control' && f.event === 'exit') audit({ ev: 'exit', requestId: id, exitCode: f.exitCode, signal: f.signal, outBytes: bytes.get(id) ?? 0 })
    if (f.type !== 'client' && !(f.type === 'control' && (f.event === 'started' || f.event === 'drain'))) bytes.delete(id)
    if (journal && journaled.has(id) && isTerminalResp(f)) { journaled.delete(id); try { journal.finish(id, f) } catch { /* best effort */ } }
    o.send(f)
  }
  const send0 = (f: ResponseFrame) => o.send(f) // a stored answer: not audited or journaled again
  const refuse = (requestId: string, reason: string) => send({ type: 'refused', requestId, reason })
  // kill switch: also polled so a running shell is cancelled without waiting for a new request
  setInterval(() => { if (o.getSettings().halted && inflight.size) { audit({ ev: 'halted-cancel', count: inflight.size }); cancelAll() } }, HALT_CHECK_MS).unref()

  async function runChrome(f: Extract<RequestFrame, { type: 'chrome_origins' | 'chrome_cookies' }>) {
    const id = f.requestId
    try {
      if (f.type === 'chrome_origins') {
        const r = await chrome.origins(f.profile, f.browser)
        audit({ ev: 'chrome', requestId: id, op: 'origins', sites: r.origins.length })
        return send({ type: 'chrome', requestId: id, profiles: r.profiles, origins: r.origins })
      }
      const r = await chrome.cookies(f.origins, f.profile, f.browser)
      audit({ ev: 'chrome', requestId: id, op: 'cookies', sites: f.origins.length, count: r.cookies.length, skipped: Object.values(r.skipped).reduce((a, b) => a + b, 0) })
      send({ type: 'chrome', requestId: id, cookies: r.cookies, skipped: r.skipped })
    } catch (e) {
      // Only our own refusals carry a message the owner should see; anything else could echo a path or a value.
      refuse(id, e instanceof ChromeRefused ? e.message : 'Could not read Chrome logins.')
    }
  }

  async function readChunk(f: Extract<RequestFrame, { type: 'read_chunk' }>, path: string) {
    const id = f.requestId
    const st = await stat(path)
    if (!st.isFile()) return send({ type: 'file_error', requestId: id, message: 'Not a regular file' })
    if (st.size > MAX_FILE_BYTES) return send({ type: 'file_error', requestId: id, message: 'File exceeds the 100 MiB limit' })
    if (!Number.isSafeInteger(f.offset) || f.offset < 0 || f.offset > st.size) return send({ type: 'file_error', requestId: id, message: 'Offset is past the end of the file' })
    const n = Math.max(0, Math.min(Number.isSafeInteger(f.length) ? f.length : TRANSFER_CHUNK_BYTES, TRANSFER_CHUNK_BYTES, st.size - f.offset))
    const buf = Buffer.alloc(n)
    const fh = await open(path, 'r')
    try { await fh.read(buf, 0, n, f.offset) } finally { await fh.close() }
    const eof = f.offset + n >= st.size
    const sha256 = eof ? await new Promise<string>((res, rej) => { const h = createHash('sha256'); createReadStream(path).on('data', (d) => h.update(d)).on('error', rej).on('end', () => res(h.digest('hex'))) }) : undefined
    send({ type: 'file_chunk', requestId: id, path, offset: f.offset, total: st.size, eof, contentBase64: buf.toString('base64'), ...(sha256 && { sha256 }) })
  }

  /** upload_chunk / transfer_status. The journal records a transfer once (begin on its first chunk, finish on its end); chunks themselves are offset-idempotent, so a redelivered chunk is never "outcome unknown". */
  async function uploadChunk(f: Extract<RequestFrame, { type: 'upload_chunk' | 'transfer_status' }>, path: string) {
    const id = f.requestId
    if (!validTransferId(f.transferId)) return send({ type: 'file_error', requestId: id, message: 'Bad transfer id' })
    const tid = f.transferId, jk = `xfer:${tid}`
    const again = (r: ResponseFrame) => send0({ ...r, requestId: id } as ResponseFrame)
    const end = (r: ResponseFrame) => { if (journal) try { journal.finish(jk, r) } catch { /* best effort */ } }
    const done = finished.get(tid) ?? (() => { const j = journal?.lookup(jk); return j?.state === 'done' ? j.result : undefined })()
    if (done) return again(done)
    if (journal?.lookup(jk)?.big) return refuse(id, ALREADY_RAN)
    if (f.type === 'transfer_status') {
      if (f.abort) {
        await transfers.abort(tid, path)
        const r: ResponseFrame = { type: 'file_error', requestId: id, message: 'Transfer aborted' }
        if (journal?.lookup(jk)?.state === 'running') end(r)
        return send0(r)
      }
      return send({ type: 'chunk_ack', requestId: id, transferId: tid, nextOffset: await transfers.held(tid, path) })
    }
    if (journal && !journal.lookup(jk)) { try { journal.begin(jk, 'upload') } catch (e) { return refuse(id, `Could not record this request on this computer: ${(e as Error).message}`) } }
    const fail = (message: string) => { const r: ResponseFrame = { type: 'file_error', requestId: id, message }; end(r); return send(r) }
    const body = Buffer.from(f.contentBase64, 'base64')
    let saved: ReturnType<typeof undo.begin> | undefined
    try {
      const r = await transfers.chunk({ transferId: tid, path, offset: f.offset, total: f.total, bytes: body, sha256: f.sha256 }, async (partial, sha256) => {
        saved = undo.begin(path)
        let mode = 0o644
        try { mode = (await stat(path)).mode & 0o7777 } catch { /* new file */ }
        await chmod(partial, mode)
        await rename(partial, path)
        saved.commit({ sha256 })
        const res: ResponseFrame = { type: 'file', requestId: id, path, ...(saved.id && { undoId: saved.id }), ...(saved.note && { note: saved.note }) }
        return res
      })
      if (r.kind === 'ack') return send({ type: 'chunk_ack', requestId: id, transferId: tid, nextOffset: r.nextOffset })
      if (r.kind === 'error') return fail(r.message)
      const res = r.value as ResponseFrame
      finished.set(tid, res); if (finished.size > 200) finished.delete(finished.keys().next().value!)
      end(res)
      return send(res)
    } catch (e) {
      saved?.discard()
      const err = e as NodeJS.ErrnoException
      return fail(`${err.code ?? 'Error'}: ${err.message}`)
    }
  }

  async function run(f: Plain, settings: DaemonSettings) {
    const id = f.requestId
    const fileError = (message: string) => send({ type: 'file_error', requestId: id, message })
    if (f.type === 'exec') {
      // The shell a frame names is the shell that runs: sh anywhere, zsh only where it exists, anything else refused by name. No name: this machine's own shell.
      if (f.shell === 'zsh' && !(o.hasZsh ?? (() => existsSync('/bin/zsh')))()) return refuse(id, 'This computer has no zsh')
      if (f.shell && f.shell !== 'zsh' && f.shell !== 'sh') return refuse(id, `This computer has no ${f.shell}`)
      const shell = o.shell ?? (f.shell === 'sh' ? '/bin/sh' : f.shell === 'zsh' ? '/bin/zsh' : undefined)
      const denial = commandDenial(f.command, o.deny)
      if (denial) return refuse(id, denial)
      let cwd = settings.localRoot
      let note = ''
      if (f.cwd) {
        const ok = await stat(f.cwd).then((s) => s.isDirectory(), () => false)
        if (ok) cwd = f.cwd
        else note = `cwd ${f.cwd} does not exist; using ${settings.localRoot}\n`
      }
      const t = Number.isFinite(f.timeoutSec) && f.timeoutSec > 0 ? Math.min(f.timeoutSec, MAX_TIMEOUT_SEC) : DEFAULT_TIMEOUT_SEC
      const sh = startShell({
        command: f.command, cwd, timeoutSec: t, shell,
        onStarted: () => {
          send({ type: 'control', requestId: id, event: 'started' })
          if (note) send({ type: 'client', requestId: id, stream: 'stderr', chunk: note })
        },
        onChunk: (stream, chunk) => send({ type: 'client', requestId: id, stream, chunk }),
      })
      inflight.set(id, sh.cancel)
      const r = await sh.done
      if (r.timedOut) send({ type: 'client', requestId: id, stream: 'stderr', chunk: `Command timed out after ${t}s\n` })
      send({ type: 'control', requestId: id, event: 'exit', exitCode: r.exitCode, signal: r.signal })
      return
    }
    if (f.type === 'spawn') {
      early.set(id, [])
      try {
      if (f.pty && !(Number.isInteger(f.pty.cols) && Number.isInteger(f.pty.rows) && f.pty.cols >= 2 && f.pty.cols <= 500 && f.pty.rows >= 2 && f.pty.rows <= 200)) return refuse(id, 'Bad terminal size')
      if (!Array.isArray(f.args) || !isAbsolute(f.cwd)) return refuse(id, 'Bad spawn request')
      const cwd = await realpath(f.cwd).catch(() => '')
      if (!cwd || !(await stat(cwd).then((s) => s.isDirectory(), () => false))) return refuse(id, `Folder not found on this computer: ${f.cwd}`)
      if (deniedPath(cwd, o.deny)) return refuse(id, DENIED_PATH)
      const command = await resolveCommand(f.command, f.env)
      if (!command) return refuse(id, `${basename(f.command)} is not installed on this computer`)
      try { o.spawnGuard?.intent(id, f.env?.TABS_SESSION_ID) } catch (e) { return refuse(id, `Could not record this process on this computer: ${(e as Error).message}`) }
      let sp!: Spawned
      const supervise = !!o.supervisor && !!o.serverUrls?.[0] && f.replay === true && !f.pty && supervisionAvailable() && o.supervisor.fits(id)
      try {
        if (supervise) { // a coding session's claude: its own supervisor, so a daemon restart does not end it
          const env: Record<string, string> = { ...(f.env ?? {}), TABS_SPAWN_ID: id }
          if (!env.PATH) env.PATH = process.env.PATH ?? '/usr/bin:/bin'
          const sup = await o.supervisor!.launch(id, urlKey(o.serverUrls![0]!), { command, args: f.args, cwd, env }, o.serverId)
          sp = startSpawn({ ...f, cwd }, command, send, o.spawnGuard, sup)
        } else sp = startSpawn({ ...f, cwd }, command, send, o.spawnGuard)
      } catch (e) { // without an answer the server waits 40 s and calls this computer offline
        o.spawnGuard?.exited(id)
        const { code, message } = e as NodeJS.ErrnoException
        return refuse(id, `Could not start this process on this computer: ${code?.startsWith('ERR_') ? code : message}`) // Node's own texts quote the argument or variable they object to
      }
      spawns.set(id, sp)
      sp.setLink(link)
      inflight.set(id, sp.cancel)
      if (over) sp.cancel() // nobody would pick it up
      for (const c of early.get(id) ?? []) sp.ctl(c) // the first stdin write (the SDK's initialize) usually lands here
      early.delete(id)
      try { await sp.done } finally { spawns.delete(id); o.supervisor?.done(id, sp.left) }
      return
      } finally { early.delete(id) }
    }
    if (f.type === 'desktop') {
      const p = desktopPlan(f)
      if ('error' in p) return refuse(id, p.error)
      const ctl = new AbortController()
      inflight.set(id, () => ctl.abort())
      const r = await runFrame(f, p.argv, cua, ctl.signal)
      audit({ ev: 'desktop', requestId: id, op: f.op, ok: r.ok, mode: r.helper?.mode, bytes: r.ok ? Buffer.byteLength(r.stdout) : 0 }) // counts only: never output
      return send({ type: 'desktop', requestId: id, ...r })
    }
    if (f.type === 'imsg') {
      // A send must carry the server's hold id (`ref`): the frame is only ever produced by the server's outbox sweep.
      const ref = f.args && typeof f.args['ref'] === 'string' ? f.args['ref'].slice(0, 64) : ''
      if (f.op === 'send' && !ref) return refuse(id, "That action was not approved on the user's computer")
      const r = await imsg.handle(f.op, f.args)
      if (r.ok) {
        const json = JSON.stringify(r.data)
        const rows = Object.values((r.data ?? {}) as Record<string, unknown>).find(Array.isArray)?.length ?? 0
        audit({ ev: 'imsg', requestId: id, op: f.op, ...(f.op === 'send' && { ref }), ok: true, rows, bytes: Buffer.byteLength(json ?? '') }) // counts only: never args or content
        return send({ type: 'imsg', requestId: id, ok: true, data: r.data })
      }
      audit({ ev: 'imsg', requestId: id, op: f.op, ok: false, code: r.code })
      return send({ type: 'imsg', requestId: id, ok: false, code: r.code, message: r.message })
    }
    if (f.type === 'restore') {
      try {
        // the restore path must pass exactly what a write to it would
        const note = await undo.restore(f.undoId, async (p) => {
          const r = await resolveScoped(settings.localRoot, p)
          if (deniedPath(r, o.deny)) throw new Error(DENIED_PATH)
          return r
        })
        return send({ type: 'file', requestId: id, path: '', note })
      } catch (e) {
        const err = e as NodeJS.ErrnoException
        return err.message === DENIED_PATH ? refuse(id, DENIED_PATH) : fileError(err.message === OUTSIDE ? OUTSIDE : `${err.code ?? 'Error'}: ${err.message}`)
      }
    }
    let saved: ReturnType<typeof undo.begin> | undefined
    try {
      const path = await resolveScoped(settings.localRoot, f.path)
      if (deniedPath(path, o.deny)) return refuse(id, DENIED_PATH)
      if (f.type === 'read_chunk') return await readChunk(f, path)
      if (f.type === 'upload_chunk' || f.type === 'transfer_status') return await uploadChunk(f, path)
      if (f.type === 'read') {
        const st = await stat(path)
        if (!st.isFile()) return fileError('Not a regular file')
        if (st.size > MAX_FILE_BYTES) return fileError('File exceeds the 100 MiB limit')
        send({ type: 'file', requestId: id, path, contentBase64: (await readFile(path)).toString('base64') })
      } else if (f.type === 'ls') {
        const names = await readdir(path, { withFileTypes: true })
        const entries = await Promise.all(names.map(async (d) => ({
          name: d.name,
          type: d.isDirectory() ? 'directory' : d.isSymbolicLink() ? 'symlink' : d.isFile() ? 'file' : 'other',
          size: await lstat(`${path}/${d.name}`).then((s) => s.size, () => 0),
        })))
        send({ type: 'file', requestId: id, path, entries })
      } else {
        if (Math.floor((f.contentBase64.length * 3) / 4) > MAX_FILE_BYTES) return fileError('File exceeds the 100 MiB limit')
        await mkdir(dirname(path), { recursive: true })
        const body = Buffer.from(f.contentBase64, 'base64')
        saved = undo.begin(path)
        writeAtomic(path, body, 0o644)
        saved.commit(body)
        send({ type: 'file', requestId: id, path, ...(saved.id && { undoId: saved.id }), ...(saved.note && { note: saved.note }) })
      }
    } catch (e) {
      saved?.discard()
      const err = e as NodeJS.ErrnoException
      fileError(err.message === OUTSIDE ? OUTSIDE : `${err.code ?? 'Error'}: ${err.message}`)
    }
  }

  // Supervised spawns a previous daemon left running for this server: taken over before the first hello, so the server finds them in liveSpawns and attaches at its offset.
  const adopted: Promise<void> = o.supervisor && o.serverUrls?.length ? o.supervisor.adopt(o.serverUrls, o.serverId).then((list) => {
    for (const a of list) {
      const sp = startSpawn({ type: 'spawn', requestId: a.id, command: '', args: [], cwd: '/', authorizedBy: 'approval', replay: true }, '', send, o.spawnGuard, { child: a.child, base: a.base, adopt: true })
      spawns.set(a.id, sp); sp.setLink(link); inflight.set(a.id, sp.cancel)
      void sp.done.finally(() => { spawns.delete(a.id); inflight.delete(a.id); o.supervisor?.done(a.id, sp.left) })
      if (over) (over === 'left' ? sp.detach : sp.cancel)()
    }
  }).catch(() => {}) : Promise.resolve()
  return {
    adopted,
    /** This daemon, or this connection, is going away: supervised spawns keep running, the rest are killed (nobody would hear them or could stop them). */
    detachAll(): void { over = 'left'; for (const [id, cancel] of inflight) (spawns.get(id)?.detach ?? cancel)() },
    /** The server is not served any more: everything it runs here ends. */
    stop(): void { over = 'stopped'; cancelAll() },
    get inflight() { return inflight.size },
    /** requestIds of spawns running (or resolving their command) now: sent in hello so the server can reconcile. */
    liveSpawns: (): string[] => [...new Set([...spawns.keys(), ...early.keys()])],
    /** Kill every spawn (the lease ran out: the server is gone). `only` limits it (the owner's long-lived ones have a longer lease). */
    cancelSpawns(only?: (owner: boolean) => boolean) { for (const sp of spawns.values()) if (!only || only(sp.owner)) sp.cancel() },
    /** Whether any server is in contact: a spawn that may be re-attached keeps more output while there is none. */
    setLink(up: boolean) { link = up; for (const sp of spawns.values()) sp.setLink(up) },
    /** Spawns running, split by who started them (the mesh's lease differs). */
    spawnOwners: (): boolean[] => [...spawns.values()].map((sp) => sp.owner),
    cancelAll,
    async handle(f: RequestFrame): Promise<void> {
      audit({
        ev: 'frame', type: f.type, requestId: f.requestId,
        ...('authorizedBy' in f && { authorizedBy: f.authorizedBy }),
        ...(f.type === 'spawn' && { cmd: basename(f.command), cwd: f.cwd }), // never args or env
        ...(f.type === 'exec' && { cmdBytes: f.command.length, cwd: f.cwd }),
        ...((f.type === 'imsg' || f.type === 'desktop') && { op: f.op }),
        ...(f.type === 'chrome_cookies' && { origins: f.origins }), // site names only; the cookies themselves are never audited
        ...('path' in f && { path: f.path }),
        ...((f.type === 'upload' || f.type === 'upload_chunk') && { contentBytes: Math.floor((f.contentBase64.length * 3) / 4) }),
        ...(f.type === 'upload_chunk' && { offset: f.offset, total: f.total }),
      })
      if (f.type === 'cancel') { inflight.get(f.requestId)?.(); return }
      if (f.type === 'spawn_ctl') { // the spawn itself passed decide()
        const sp = spawns.get(f.spawnId)
        if (sp) sp.ctl(f)
        else if (early.has(f.spawnId)) early.get(f.spawnId)!.push(f)
        else if (f.op === 'attach') send({ type: 'refused', requestId: f.spawnId, reason: SPAWN_UNKNOWN }) // it ended, or was stopped: the server falls back to a resume
        return
      }
      const settings = o.getSettings()
      if (settings.halted) { cancelAll(); return refuse(f.requestId, HALTED) }
      // Chrome import bypasses the local tool permission on purpose: the owner's click (authorizedBy 'approval') and the Keychain prompt are the consents.
      if (f.type === 'chrome_origins' || f.type === 'chrome_cookies') {
        if (f.authorizedBy !== 'approval') return refuse(f.requestId, "That action was not approved on the user's computer")
        if (inflight.has(f.requestId)) return
        inflight.set(f.requestId, () => {})
        try { await runChrome(f) } finally { inflight.delete(f.requestId) }
        return
      }
      if (f.type === 'link_offer') {
        if (f.authorizedBy !== 'approval') return refuse(f.requestId, "That action was not approved on the user's computer")
        const ok = decide('run-command', f.authorizedBy, settings) // a code-scoped link lets that server start sessions here: it needs the same permission as running a command
        if (!ok.allow) return refuse(f.requestId, ok.reason)
        if (!o.linkOffer) return refuse(f.requestId, 'No Tabs server runs on this computer')
        try { const r = await o.linkOffer(); audit({ ev: 'link_offer', requestId: f.requestId }); return send({ type: 'link', requestId: f.requestId, ...r }) } catch { return refuse(f.requestId, 'The Tabs server on this computer would not make a link code') }
      }
      if (!(f.type in ACTION)) return refuse((f as { requestId: string }).requestId, 'Unknown request') // never fall through to decide() with no action
      const d = decide(actionOf(f), f.authorizedBy, settings)
      if (!d.allow) { send({ type: 'refused', requestId: f.requestId, reason: d.reason }); return }
      if (inflight.has(f.requestId)) return // duplicate delivery
      if (journal && sideEffect(f)) {
        // redelivered after a restart (its ack was lost): answer from the journal, never rerun
        const j = journal.lookup(f.requestId)
        if (j) return j.state === 'done' && j.result ? send0(j.result) : refuse(f.requestId, j.state === 'done' ? ALREADY_RAN : RESTARTED)
        try { journal.begin(f.requestId, f.type); journaled.add(f.requestId) } catch (e) { return refuse(f.requestId, `Could not record this request on this computer: ${(e as Error).message}`) }
      }
      inflight.set(f.requestId, () => {})
      try { await run(f, settings) } finally { inflight.delete(f.requestId) }
    },
  }
}
