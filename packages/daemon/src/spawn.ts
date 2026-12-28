import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { deprioritize } from './memprotect.js'
import { applyBrowserShim } from './browsershim.js'
import { ptyModule, PtyChild, scriptArgv } from './pty.js'
import type { SpawnGuard } from './spawnreg.js'
import type { SupChild } from './supervisor.js'
import { SPAWN_GAP, SPAWN_RETAIN, SPAWN_WINDOW, type RequestFrame, type ResponseFrame } from '@tabs/protocol'

type SpawnFrame = Extract<RequestFrame, { type: 'spawn' }>
type CtlFrame = Extract<RequestFrame, { type: 'spawn_ctl' }>

const FLUSH_MS = 25
const DRAIN_MS = 1000
const KILL_GRACE_MS = 2000
const live = new Set<number>() // pgids of running spawns
/** Process ids of the running spawns the daemon itself owns (a supervised one is not tracked). */
export const livePids = (): number[] => [...live]
process.on('exit', () => { for (const pid of live) try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ } })

const SCRIPT_BINS = ['/usr/bin/script', '/bin/script', '/usr/local/bin/script']
const executable = (p: string): boolean => { try { accessSync(p, constants.X_OK); return statSync(p).isFile() } catch { return false } }

/** Every program with this bare name, best first: the usual installer dirs, then PATH. */
export const installed = (cmd: string, env: Record<string, string> = {}, home = homedir()): string[] =>
  [...new Set([join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.claude/local'), ...(env.PATH ?? process.env.PATH ?? '').split(':')])].filter(Boolean).map((d) => join(d, cmd)).filter(executable)

/** What the owner's login shell runs for it (GUI-started daemons get a minimal PATH). */
export const inLoginShell = (cmd: string): Promise<string | undefined> => new Promise((res) => {
  execFile(process.env.SHELL || '/bin/sh', ['-ilc', `command -v ${cmd}`], { timeout: 3000, killSignal: 'SIGKILL', encoding: 'utf8' }, (_e, out) => { // an interactive shell ignores SIGTERM: one stuck in its profile would never be answered for
    const p = String(out ?? '').trim().split('\n').pop() ?? ''
    res(isAbsolute(p) && executable(p) ? p : undefined)
  })
})

/** Where a bare command name lives: installed, else in the login shell. */
export async function resolveCommand(cmd: string, env: Record<string, string> = {}, home = homedir()): Promise<string | undefined> {
  if (cmd === '$SHELL') return [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].find((c) => c && isAbsolute(c) && executable(c)) // the owner's login shell here
  if (isAbsolute(cmd)) return executable(cmd) ? cmd : undefined
  if (!/^[\w.+-]+$/.test(cmd)) return undefined // a name, never a path or shell text
  return installed(cmd, env, home)[0] ?? inLoginShell(cmd)
}

/** `pty`: node-pty. `script`: a pty through script(1), no resize. `line`: no terminal possible, plain pipes (the owner is told). `pipe`: a plain spawn. */
export type SpawnMode = 'pipe' | 'pty' | 'script' | 'line'
export interface Spawned {
  ctl(f: CtlFrame): void; cancel(): void; done: Promise<void>; mode: SpawnMode
  /** The owner started it (approved on their computer), not a standing grant: it may outlive its server for hours. */
  owner: boolean
  /** Whether a server is in contact. With none, a `replay` spawn may hold much more unacknowledged output before it pauses (SPAWN_RETAIN, not SPAWN_WINDOW). */
  setLink(up: boolean): void
  /** The daemon is going away: a supervised spawn keeps running (its socket closes, no exit is reported); any other is killed as before. */
  detach(): void
  /** Let go while it runs (`detach`, or another daemon took it over): its supervisor and registry record must stay. */
  readonly left: boolean
}
/** A child that runs under its own supervisor (supervisor.ts): `base` is where the output the supervisor still holds starts; `adopt` = a restarted daemon taking it over (no `started`). */
export interface Supervised { child: SupChild; base: number; adopt?: boolean }

/** Run one long-lived child for a `spawn` frame and stream it as response frames. Resolves after `exit` is sent. `command` must already be resolved. */
export function startSpawn(f: SpawnFrame, command: string, send: (r: ResponseFrame) => void, guard?: SpawnGuard, sup?: Supervised): Spawned {
  const id = f.requestId
  const env: Record<string, string> = { ...(f.pty ? { HOME: homedir(), TERM: 'xterm-256color' } : {}), ...f.env, TABS_SPAWN_ID: id } // the marker is how a boot scan finds a child exec'd before its pid was recorded
  if (!env.PATH) env.PATH = process.env.PATH ?? '/usr/bin:/bin'
  applyBrowserShim(env)
  const plain = (cmd: string, args: string[]): ChildProcess => spawn(cmd, args, { cwd: f.cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let mode: SpawnMode = 'pipe'
  let child!: ChildProcess
  let pty: PtyChild | undefined
  let note = ''
  if (sup) { child = sup.child as unknown as ChildProcess } else if (f.pty) {
    const { cols, rows } = f.pty
    try { const p = ptyModule.get()?.spawn(command, f.args, { name: 'xterm-256color', cols, rows, cwd: f.cwd, env }); if (p) { pty = new PtyChild(p); child = pty as unknown as ChildProcess; mode = 'pty' } } catch { /* does not load or spawn here: next way */ }
    if (!child) {
      const sc = ptyModule.script && process.platform === 'linux' ? SCRIPT_BINS.find(executable) : undefined // BSD script(1) needs a real tty on stdin
      if (sc) { const a = scriptArgv(command, f.args, cols, rows); child = plain(sc, a.args); mode = 'script'; note = 'Terminal through script(1): window resizing is not supported on this computer.' }
      else { child = plain(command, f.args); mode = 'line'; note = 'No terminal is available on this computer (no node-pty, no script): line mode. Full-screen programs and colors will not work.' }
    }
  } else child = plain(command, f.args)
  if (child.pid && !sup) { deprioritize(child.pid); live.add(child.pid); guard?.spawned(id, child.pid) } // a supervised child is never tracked: nothing may kill it when this daemon dies
  const replay = f.replay === true
  const base0 = sup?.base ?? 0
  let unacked = 0 // stdout bytes the server has not acknowledged
  let got = base0 // all stdout bytes read from the child
  let produced = base0 // stdout bytes already sent as frames (offset of the next chunk)
  let committed = base0 // the server holds everything before this offset durably
  let link = true
  const retained: { off: number; len: number; text: string }[] = [] // replay only: sent chunks the server has not committed, for a server that comes back
  let paused = false
  let exited = false
  let killTimer: NodeJS.Timeout | undefined
  const line = mode === 'line'
  const bufs = { stdout: note ? `\x1b[2m${note}\x1b[0m\r\n` : '', stderr: '' }
  const flush = () => {
    for (const s of ['stdout', 'stderr'] as const) if (bufs[s]) {
      const chunk = bufs[s]; bufs[s] = ''
      if (replay && s === 'stdout') { const len = Buffer.byteLength(chunk); retained.push({ off: produced, len, text: chunk }); send({ type: 'client', requestId: id, stream: s, chunk, off: produced }); produced += len }
      else send({ type: 'client', requestId: id, stream: s, chunk })
    }
  }
  const tick = setInterval(flush, FLUSH_MS)
  const setPaused = (p: boolean) => {
    if (p === paused) return
    paused = p
    for (const s of [child.stdout, child.stderr]) if (p) s?.pause(); else s?.resume()
  }
  /** Pause the child while too much output is unacknowledged (or, for a replay spawn, uncommitted); lossless, the process just waits. */
  const reeval = () => {
    const lim = link ? SPAWN_WINDOW : SPAWN_RETAIN
    if (!paused && (unacked > lim || (replay && got - committed > SPAWN_RETAIN))) setPaused(true)
    else if (paused && unacked <= lim / 2 && (!replay || got - committed <= SPAWN_RETAIN / 2)) setPaused(false)
  }
  const commit = (off: number) => {
    committed = Math.max(committed, Math.min(off, produced))
    ;(child as unknown as { commit?: (o: number) => void }).commit?.(committed) // a supervisor drops what the server holds
    while (retained[0] && retained[0].off + retained[0].len <= committed) retained.shift()
    reeval()
  }
  /** A server (the same one back after a restart) takes the output from byte `from` on: resend what is held, then carry on live. */
  const attach = (from: number): boolean => {
    flush()
    if (!replay || from > produced || from < (retained[0]?.off ?? produced)) return false
    send({ type: 'control', requestId: id, event: 'attached', bytes: produced, pid: child.pid })
    for (const r of retained) {
      if (r.off + r.len <= from) continue
      const text = r.off >= from ? r.text : Buffer.from(r.text).subarray(from - r.off).toString('utf8') // the server's cursor is a line end: always a character boundary
      send({ type: 'client', requestId: id, stream: 'stdout', chunk: text, off: Math.max(r.off, from) })
    }
    unacked = produced - from
    link = true
    commit(from)
    return true
  }
  for (const s of ['stdout', 'stderr'] as const) {
    const dec = new StringDecoder('utf8')
    child[s]!.on('data', (b: Buffer) => {
      const t = line ? dec.write(b).replace(/\r?\n/g, '\r\n') : dec.write(b) // no tty to translate newlines for xterm
      bufs[s] += t
      if (s === 'stdout') { const n = Buffer.byteLength(t); unacked += n; got += n; reeval() }
    })
    child[s]!.on('end', () => { bufs[s] += dec.end() })
  }
  child.stdin!.on('error', () => { /* child closed its stdin */ })
  const signal = (sig: NodeJS.Signals) => { try { if (child.pid) process.kill(-child.pid, sig) } catch { try { child.kill(sig) } catch { /* gone */ } } }
  const kill = (sig: NodeJS.Signals = 'SIGTERM') => {
    signal(sig)
    if (sig !== 'SIGKILL' && !killTimer) killTimer = setTimeout(() => { if (!exited) signal('SIGKILL') }, KILL_GRACE_MS)
  }
  let detachedNow = false
  let resolveDone!: () => void
  const done = new Promise<void>((res) => {
    resolveDone = res
    let finished = false
    const fin = (exitCode: number | null, sg: string | null) => {
      if (finished || detachedNow) return
      finished = true
      exited = true
      clearInterval(tick); clearTimeout(killTimer); flush(); if (child.pid) live.delete(child.pid)
      guard?.exited(id)
      send({ type: 'control', requestId: id, event: 'exit', exitCode, signal: sg })
      sup?.child.bye() // the supervisor's work is done
      res()
    }
    child.on('error', (e) => { bufs.stderr += `spawn failed: ${e.message}\n`; fin(127, null) })
    child.on('spawn', () => send({ type: 'control', requestId: id, event: 'started', pid: child.pid, command }))
    child.on('close', (code, sg) => fin(code, sg))
    // a backgrounded grandchild can hold the pipes open: finish shortly after the child itself exits
    child.on('exit', (code, sg) => {
      exited = true
      setTimeout(() => { child.stdout?.destroy(); child.stderr?.destroy(); fin(code, sg) }, DRAIN_MS).unref()
    })
  })
  const detach = () => {
    if (!sup) return kill('SIGKILL')
    detachedNow = true
    clearInterval(tick); clearTimeout(killTimer)
    sup.child.detach()
    resolveDone()
  }
  sup?.child.on('taken', detach)
  if (sup && !sup.adopt) queueMicrotask(() => { if (!detachedNow) send({ type: 'control', requestId: id, event: 'started', pid: child.pid, command }) })
  return {
    done, mode, owner: f.authorizedBy === 'approval',
    detach,
    get left() { return detachedNow },
    setLink(up) { if (up !== link) { link = up; reeval() } },
    cancel: () => kill('SIGKILL'),
    ctl(c) {
      if (c.op === 'ack') { unacked = Math.max(0, unacked - (c.bytes ?? 0)); reeval() }
      else if (c.op === 'commit') commit(c.off ?? 0)
      else if (c.op === 'attach') { if (!attach(c.off ?? 0)) send({ type: 'refused', requestId: id, reason: SPAWN_GAP }) }
      else if (c.op === 'stdin') {
        let data = c.data ?? ''
        if (line) { bufs.stdout += data.replace(/\r/g, '\r\n'); data = data.replace(/\r/g, '\n') } // no tty echo or ICRNL: do both here
        const n = Buffer.byteLength(data)
        if (child.stdin?.writable) child.stdin.write(data, () => send({ type: 'control', requestId: id, event: 'drain', bytes: n }))
        else send({ type: 'control', requestId: id, event: 'drain', bytes: n })
      }
      else if (c.op === 'eof') child.stdin?.end()
      else if (c.op === 'kill') kill(c.signal ?? 'SIGTERM')
      else if (c.op === 'resize') { const { cols, rows } = c; if (pty && Number.isInteger(cols) && Number.isInteger(rows) && cols! >= 2 && cols! <= 500 && rows! >= 2 && rows! <= 200) pty.resize(cols!, rows!) }
    },
  }
}
