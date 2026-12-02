import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { ptyModule, PtyChild, scriptArgv } from './pty.js'
import type { SpawnGuard } from './spawnreg.js'
import { SPAWN_WINDOW, type RequestFrame, type ResponseFrame } from '@boathouse/protocol'

type SpawnFrame = Extract<RequestFrame, { type: 'spawn' }>
type CtlFrame = Extract<RequestFrame, { type: 'spawn_ctl' }>

const FLUSH_MS = 25
const DRAIN_MS = 1000
const KILL_GRACE_MS = 2000
const live = new Set<number>() // pgids of running spawns
process.on('exit', () => { for (const pid of live) try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ } })

const SCRIPT_BINS = ['/usr/bin/script', '/bin/script', '/usr/local/bin/script']
const executable = (p: string): boolean => { try { accessSync(p, constants.X_OK); return statSync(p).isFile() } catch { return false } }

/** Where a bare command name may live: the usual installer dirs first, then PATH, then the login shell (GUI-started daemons get a minimal PATH). */
export async function resolveCommand(cmd: string, env: Record<string, string> = {}, home = homedir()): Promise<string | undefined> {
  if (cmd === '$SHELL') return [process.env.SHELL, '/bin/zsh', '/bin/bash', '/bin/sh'].find((c) => c && isAbsolute(c) && executable(c)) // the owner's login shell here
  if (isAbsolute(cmd)) return executable(cmd) ? cmd : undefined
  if (!/^[\w.+-]+$/.test(cmd)) return undefined // a name, never a path or shell text
  const dirs = [join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', join(home, '.claude/local'), ...(env.PATH ?? process.env.PATH ?? '').split(':')]
  const hit = dirs.filter(Boolean).map((d) => join(d, cmd)).find(executable)
  if (hit) return hit
  const sh = process.env.SHELL || '/bin/sh'
  return new Promise((res) => {
    execFile(sh, ['-ilc', `command -v ${cmd}`], { timeout: 3000, encoding: 'utf8' }, (_e, out) => {
      const p = String(out ?? '').trim().split('\n').pop() ?? ''
      res(isAbsolute(p) && executable(p) ? p : undefined)
    })
  })
}

/** `pty`: node-pty. `script`: a pty through script(1), no resize. `line`: no terminal possible, plain pipes (the owner is told). `pipe`: a plain spawn. */
export type SpawnMode = 'pipe' | 'pty' | 'script' | 'line'
export interface Spawned { ctl(f: CtlFrame): void; cancel(): void; done: Promise<void>; mode: SpawnMode }

/** Run one long-lived child for a `spawn` frame and stream it as response frames. Resolves after `exit` is sent. `command` must already be resolved. */
export function startSpawn(f: SpawnFrame, command: string, send: (r: ResponseFrame) => void, guard?: SpawnGuard): Spawned {
  const id = f.requestId
  const env: Record<string, string> = { ...(f.pty ? { HOME: homedir(), TERM: 'xterm-256color' } : {}), ...f.env, BOATHOUSE_SPAWN_ID: id } // the marker is how a boot scan finds a child exec'd before its pid was recorded
  if (!env.PATH) env.PATH = process.env.PATH ?? '/usr/bin:/bin'
  const plain = (cmd: string, args: string[]): ChildProcess => spawn(cmd, args, { cwd: f.cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let mode: SpawnMode = 'pipe'
  let child!: ChildProcess
  let pty: PtyChild | undefined
  let note = ''
  if (f.pty) {
    const { cols, rows } = f.pty
    try { const p = ptyModule.get()?.spawn(command, f.args, { name: 'xterm-256color', cols, rows, cwd: f.cwd, env }); if (p) { pty = new PtyChild(p); child = pty as unknown as ChildProcess; mode = 'pty' } } catch { /* does not load or spawn here: next way */ }
    if (!child) {
      const sc = ptyModule.script && process.platform === 'linux' ? SCRIPT_BINS.find(executable) : undefined // BSD script(1) needs a real tty on stdin
      if (sc) { const a = scriptArgv(command, f.args, cols, rows); child = plain(sc, a.args); mode = 'script'; note = 'Terminal through script(1): window resizing is not supported on this computer.' }
      else { child = plain(command, f.args); mode = 'line'; note = 'No terminal is available on this computer (no node-pty, no script): line mode. Full-screen programs and colors will not work.' }
    }
  } else child = plain(command, f.args)
  if (child.pid) { live.add(child.pid); guard?.spawned(id, child.pid) }
  let unacked = 0
  let paused = false
  let exited = false
  let killTimer: NodeJS.Timeout | undefined
  const line = mode === 'line'
  const bufs = { stdout: note ? `\x1b[2m${note}\x1b[0m\r\n` : '', stderr: '' }
  const flush = () => {
    for (const s of ['stdout', 'stderr'] as const) if (bufs[s]) { const chunk = bufs[s]; bufs[s] = ''; send({ type: 'client', requestId: id, stream: s, chunk }) }
  }
  const tick = setInterval(flush, FLUSH_MS)
  const setPaused = (p: boolean) => {
    if (p === paused) return
    paused = p
    for (const s of [child.stdout, child.stderr]) if (p) s?.pause(); else s?.resume()
  }
  for (const s of ['stdout', 'stderr'] as const) {
    const dec = new StringDecoder('utf8')
    child[s]!.on('data', (b: Buffer) => {
      const t = line ? dec.write(b).replace(/\r?\n/g, '\r\n') : dec.write(b) // no tty to translate newlines for xterm
      bufs[s] += t
      unacked += Buffer.byteLength(t)
      if (unacked > SPAWN_WINDOW) setPaused(true)
    })
    child[s]!.on('end', () => { bufs[s] += dec.end() })
  }
  child.stdin!.on('error', () => { /* child closed its stdin */ })
  const signal = (sig: NodeJS.Signals) => { try { if (child.pid) process.kill(-child.pid, sig) } catch { try { child.kill(sig) } catch { /* gone */ } } }
  const kill = (sig: NodeJS.Signals = 'SIGTERM') => {
    signal(sig)
    if (sig !== 'SIGKILL' && !killTimer) killTimer = setTimeout(() => { if (!exited) signal('SIGKILL') }, KILL_GRACE_MS)
  }
  const done = new Promise<void>((res) => {
    let finished = false
    const fin = (exitCode: number | null, sg: string | null) => {
      if (finished) return
      finished = true
      exited = true
      clearInterval(tick); clearTimeout(killTimer); flush(); if (child.pid) live.delete(child.pid)
      guard?.exited(id)
      send({ type: 'control', requestId: id, event: 'exit', exitCode, signal: sg })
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
  return {
    done, mode,
    cancel: () => kill('SIGKILL'),
    ctl(c) {
      if (c.op === 'ack') { unacked = Math.max(0, unacked - (c.bytes ?? 0)); if (unacked <= SPAWN_WINDOW / 2) setPaused(false) }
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
