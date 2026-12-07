import { EventEmitter } from 'node:events'
import { Readable, Writable } from 'node:stream'
import type { SpawnedProcess } from '@anthropic-ai/claude-agent-sdk'
import type { AuthorizedBy, RequestFrame, ResponseFrame } from '@boathouse/protocol'
import { OFFLINE_MESSAGE, SPAWN_UNSUPPORTED, machineCanSpawn, type Bridge } from './bridge.js'
import { uid } from './util.js'

export interface RemoteSpawnOpts {
  machineId: string
  command: string
  args: string[]
  cwd: string
  env: Record<string, string | undefined>
  lookup?: boolean
  /** false: a plain child that dies with the link and is never taken over after a restart (no replay buffer, nothing for the server to commit). Default true: the stream a coding session's `claude` is adopted from. */
  replay?: boolean
  pty?: { cols: number; rows: number }
  authorizedBy: AuthorizedBy
  signal?: AbortSignal
  onStderr?: (t: string) => void
  /** How long the daemon may take to say `started` after pickup (ms). Default 40 s. */
  startTimeoutMs?: number
  /** Take over a process this daemon already runs (this server restarted, or lost the daemon for a while) instead of starting one: `rid` is the original spawn's id, `from` the byte offset of its stdout to continue at (a line end). `ready` resolves when the daemon has attached, rejects when the process is gone. */
  adopt?: { rid: string; from: number }
  /** The stdout offset (a line end) up to which this server has durably handled the output; called as `consumed` advances. The daemon is told it may forget what is before it. */
  onCursor?: (off: number) => void
  /** How long a started process may stay out of reach before it is given up (ms). Default 24 h; the daemon's own lease ends it sooner. */
  maxOfflineMs?: number
  /** The link to the computer dropped (`false`: the process keeps running there and is taken over again when it returns) or came back (`true`). */
  onLink?: (up: boolean) => void
}
export type RemoteProcess = SpawnedProcess & {
  ready: Promise<{ pid?: number; command?: string }>
  /** A `pty` spawn only: the new window size. */
  resize(cols: number, rows: number): void
  /** The spawn's id on the daemon (what `adopt.rid` takes after a restart). */
  rid: string
  /** The caller has fully handled the stdout line that carried message `uuid`: the resume point moves past it. */
  consumed(uuid: string): void
}

const LONG_MS = 24 * 3600_000
const PART_CHARS = 16_384 // x4 bytes of utf8 = 64 KiB per stdin frame
/** stdin frames in flight before waiting for the daemon's drains. One at a time cost a full poll round trip per 16 K chars: a picture (MBs of base64 in one SDK message) took minutes over a slow link, with every control message (approval, interrupt) stuck behind it. Bounded so other frames for the machine still get through. */
const STDIN_WINDOW = 48

/** Cut `s` into pieces of at most `n` UTF-16 units that never split a surrogate pair. */
const parts = (s: string, n: number): string[] => {
  const out: string[] = []
  for (let i = 0; i < s.length;) {
    let e = Math.min(s.length, i + n)
    if (e < s.length && (s.charCodeAt(e - 1) & 0xfc00) === 0xd800) e--
    out.push(s.slice(i, e)); i = e
  }
  return out
}

/**
 * A SpawnedProcess whose process runs under a paired computer's daemon (`spawn` frames over the bridge). The SDK's
 * `spawnClaudeCodeProcess` hook can return it as is. stdout is flow-controlled (the daemon pauses the child until
 * the consumer reads), stdin writes complete when the daemon confirms them, and a machine that goes offline or a
 * rejected request ends the streams with a plain-words error.
 */
export function spawnRemote(bridge: Bridge, o: RemoteSpawnOpts): RemoteProcess {
  const rid = o.adopt?.rid ?? uid()
  const ev = new EventEmitter()
  const st = { killed: false, exitCode: null as number | null, signalCode: null as NodeJS.Signals | null, finished: false, started: false }
  const waiters: ((e?: Error) => void)[] = [] // stdin writes awaiting the daemon's drain
  let held = 0 // output bytes pushed but not yet acknowledged to the daemon
  const timers: ReturnType<typeof setTimeout>[] = []
  let unwatch = (): void => {}
  let resolveReady!: (v: { pid?: number; command?: string }) => void
  let rejectReady!: (e: Error) => void
  const ready = new Promise<{ pid?: number; command?: string }>((res, rej) => { resolveReady = res; rejectReady = rej })
  ready.catch(() => {})

  // stdout position: `partialStart` is the offset of the first byte of `partial` (the unfinished last line); every complete line before it was handed on
  let partial = ''
  let partialStart = o.adopt?.from ?? 0
  let reattaching = false // an attach is out: frames that do not continue at `expect` are dropped until it answers
  let detached = false
  let cursor = o.adopt?.from ?? 0
  const ends = new Map<string, number>() // message uuid -> the offset just past its line
  let commitTimer: ReturnType<typeof setTimeout> | undefined
  const expect = (): number => partialStart + Buffer.byteLength(partial)
  const track = (chunk: string): void => {
    const data = partial + chunk
    let pos = 0, cur = partialStart
    for (let i = data.indexOf('\n'); i >= 0; i = data.indexOf('\n', pos)) {
      const line = data.slice(pos, i)
      cur += Buffer.byteLength(line) + 1
      pos = i + 1
      if (o.onCursor && line.length > 2) { try { const u = (JSON.parse(line) as { uuid?: unknown } | null)?.uuid; if (typeof u === 'string') ends.set(u, cur) } catch { /* not a message */ } }
    }
    partial = data.slice(pos)
    partialStart = cur
    if (ends.size > 4000) for (const k of [...ends.keys()].slice(0, 1000)) ends.delete(k)
  }
  const consumed = (uuid: string): void => {
    const e = ends.get(uuid)
    if (e === undefined || e <= cursor || st.finished) return
    cursor = e
    ends.delete(uuid)
    o.onCursor?.(cursor) // the caller makes it durable first; only then may the daemon forget the bytes
    clearTimeout(commitTimer)
    commitTimer = setTimeout(() => { if (!st.finished) ctl({ op: 'commit', off: cursor }) }, 300)
    commitTimer.unref?.()
  }

  const ctl = (c: { op: 'stdin' | 'eof' | 'ack' | 'resize' | 'kill' | 'attach' | 'commit'; data?: string; bytes?: number; off?: number; cols?: number; rows?: number; signal?: 'SIGINT' | 'SIGTERM' | 'SIGKILL' }) =>
    bridge.send(o.machineId, { type: 'spawn_ctl', requestId: uid(), spawnId: rid, ...c })
  const ack = (n: number) => { if (n > 0 && !st.finished) ctl({ op: 'ack', bytes: n }) }

  const stdout = new Readable({
    highWaterMark: 64 * 1024,
    encoding: 'utf8',
    read() { if (held) { const n = held; held = 0; ack(n) } },
  })
  const stdin = new Writable({
    decodeStrings: false,
    write(chunk: string | Buffer, _enc, cb) {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      const ps = parts(text, PART_CHARS)
      if (!ps.length) return cb()
      let sent = 0, drained = 0, over = false
      const end = (e?: Error): void => { if (!over) { over = true; cb(e) } }
      const pump = (): void => { // the bridge queue is FIFO and the daemon handles spawn_ctl in order, so pipelined parts still land in order
        while (!over && sent < ps.length && sent - drained < STDIN_WINDOW) {
          if (st.finished) return end(new Error('The process has ended'))
          const i = sent++
          waiters.push((e) => { if (e) return end(e); if (++drained === ps.length) end(); else pump() })
          ctl({ op: 'stdin', data: ps[i] })
        }
      }
      pump()
    },
    final(cb) { if (!st.finished) ctl({ op: 'eof' }); cb() },
  })

  const cleanup = () => {
    unwatch()
    clearTimeout(commitTimer)
    for (const t of timers) clearTimeout(t)
    o.signal?.removeEventListener('abort', onAbort)
    const w = waiters.splice(0)
    for (const f of w) f(new Error('The process has ended'))
  }
  const finish = (code: number | null, sig: NodeJS.Signals | null, err?: Error) => {
    if (st.finished) return
    st.finished = true
    st.exitCode = code
    st.signalCode = sig
    cleanup()
    if (err) { rejectReady(err); if (ev.listenerCount('error')) ev.emit('error', err) }
    stdin.destroy()
    // exit after the consumer has read everything; a consumer that never reads still gets it
    let sent = false
    const fire = () => { if (sent) return; sent = true; ev.emit('exit', code, sig) }
    stdout.once('end', fire)
    stdout.push(null)
    if (!stdout.readableFlowing) setImmediate(fire)
  }
  // Failing a spawn the daemon may still run must tell it to stop: aborting the request queues a `cancel` that is delivered when the link returns.
  const abortReq = new AbortController()
  let ended = false // a terminal frame came back: nothing is left to cancel
  const fail = (e: Error) => { if (!ended && !st.finished) abortReq.abort(); finish(null, 'SIGKILL', e) }

  function onAbort() { kill('SIGTERM') }
  const kill = (sig: NodeJS.Signals): boolean => {
    if (st.finished) return false
    st.killed = true
    ctl({ op: 'kill', signal: sig === 'SIGKILL' || sig === 'SIGINT' ? sig : 'SIGTERM' })
    return true
  }

  const onFrame = (f: ResponseFrame) => {
    if (f.type === 'refused' || (f.type === 'control' && f.event === 'exit')) ended = true
    if (st.finished) return
    if (f.type === 'client') {
      if (f.stream === 'stderr') return void o.onStderr?.(f.chunk)
      let chunk = f.chunk
      if (f.off !== undefined) { // a replay spawn: each chunk says where it sits, so a repeat (queued frames resent, or a replay) is dropped and a hole is asked for again
        const at = expect()
        if (f.off + Buffer.byteLength(chunk) <= at) return
        if (f.off > at) { if (!reattaching && !detached) { reattaching = true; ctl({ op: 'attach', off: at }) } return }
        if (f.off < at) chunk = Buffer.from(chunk).subarray(at - f.off).toString('utf8')
        track(chunk)
      }
      const n = Buffer.byteLength(chunk)
      if (stdout.push(chunk)) ack(n + held), (held = 0)
      else held += n // acked from read() once the consumer drains
    } else if (f.type === 'control') {
      if (f.event === 'started') { st.started = true; resolveReady({ pid: f.pid, command: f.command }) }
      else if (f.event === 'attached') { st.started = true; reattaching = false; held = 0; resolveReady({ pid: f.pid }); if (detached) { detached = false; o.onLink?.(true) } }
      else if (f.event === 'drain') waiters.shift()?.()
      else if (f.event === 'exit') finish(f.exitCode ?? null, (f.signal as NodeJS.Signals | null) ?? null)
    } else if (f.type === 'refused') fail(new Error(f.reason))
  }

  const m = bridge.machines.get(o.machineId)
  if (!o.adopt && m && !machineCanSpawn(m)) setImmediate(() => fail(new Error(SPAWN_UNSUPPORTED)))
  else {
    // Before the process is up an offline computer fails the start. After it, the process keeps running over there: wait for the computer and take the output up again.
    const down = (): void => {
      if (st.finished) return
      if (!st.started) { if (!o.adopt) kill('SIGKILL'); return fail(new Error(OFFLINE_MESSAGE)) }
      detached = true
      o.onLink?.(false)
      unwatch = bridge.onOnline(o.machineId, up)
      const give = setTimeout(() => { if (detached && !st.finished) fail(new Error(OFFLINE_MESSAGE)) }, o.maxOfflineMs ?? LONG_MS)
      give.unref?.()
      timers.push(give)
    }
    const up = (): void => {
      if (st.finished) return
      unwatch = bridge.watchOffline(o.machineId, down)
      reattaching = true
      bridge.send(o.machineId, { type: 'spawn_ctl', requestId: uid(), spawnId: rid, op: 'attach', off: expect() })
    }
    unwatch = bridge.watchOffline(o.machineId, down)
    timers.push(setTimeout(() => { if (!st.started) { if (!o.adopt) kill('SIGKILL'); fail(new Error(OFFLINE_MESSAGE)) } }, o.startTimeoutMs ?? 40_000))
    o.signal?.addEventListener('abort', onAbort, { once: true })
    const frame: RequestFrame = o.adopt
      ? { type: 'spawn_ctl', requestId: rid, spawnId: rid, op: 'attach', off: o.adopt.from }
      : { type: 'spawn', requestId: rid, command: o.command, args: o.args, cwd: o.cwd, env: Object.fromEntries(Object.entries(o.env).filter((e): e is [string, string] => e[1] !== undefined)), ...(o.lookup ? { lookup: true } : {}), ...(o.pty ? { pty: o.pty } : {}), authorizedBy: o.authorizedBy, ...(o.pty || o.replay === false ? {} : { replay: true as const }) }
    bridge.request(frame, { onFrame, timeoutMs: LONG_MS, machineId: o.machineId, signal: abortReq.signal, ...(o.adopt ? { adopt: true as const } : {}) })
      .then((f) => { if (!st.finished) onFrame(f) }, (e: Error) => fail(e))
  }

  // defineProperties, not Object.assign: assign would copy the getters' values once
  return Object.defineProperties(ev, {
    stdin: { value: stdin }, stdout: { value: stdout }, ready: { value: ready }, kill: { value: kill }, rid: { value: rid }, consumed: { value: consumed },
    resize: { value: (cols: number, rows: number) => { if (!st.finished) ctl({ op: 'resize', cols, rows }) } },
    killed: { get: () => st.killed }, exitCode: { get: () => st.exitCode }, signalCode: { get: () => st.signalCode },
  }) as unknown as RemoteProcess
}
