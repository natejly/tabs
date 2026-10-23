import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { scrubEnv } from './env.js'

export interface ShellOpts {
  command: string
  cwd: string
  timeoutSec: number
  onChunk: (stream: 'stdout' | 'stderr', chunk: string) => void
  onStarted?: () => void
  shell?: string
}
export interface ShellResult { exitCode: number | null; signal: string | null; timedOut: boolean }

const FLUSH_MS = 100
const live = new Set<number>() // pgids of running shells
process.on('exit', () => { for (const pid of live) try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ } })

/** zsh -lc in its own process group; output batched every 100 ms; timeout/cancel kill the whole group. */
export function startShell(o: ShellOpts): { done: Promise<ShellResult>; cancel: () => void } {
  const sh = o.shell ?? (existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/sh')
  const child = spawn(sh, ['-lc', o.command], {
    cwd: o.cwd,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...scrubEnv(process.env), BOATHOUSE_AGENT: '1' },
  })
  let timedOut = false
  if (child.pid) live.add(child.pid)
  const kill = () => {
    try { if (child.pid) process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
  }
  const bufs = { stdout: '', stderr: '' }
  const flush = () => {
    for (const s of ['stdout', 'stderr'] as const) if (bufs[s]) { const c = bufs[s]; bufs[s] = ''; o.onChunk(s, c) }
  }
  const tick = setInterval(flush, FLUSH_MS)
  const timer = setTimeout(() => { timedOut = true; kill() }, o.timeoutSec * 1000)
  for (const s of ['stdout', 'stderr'] as const) {
    const dec = new StringDecoder('utf8')
    child[s].on('data', (b: Buffer) => { bufs[s] += dec.write(b) })
    child[s].on('end', () => { bufs[s] += dec.end() })
  }
  const done = new Promise<ShellResult>((res) => {
    const fin = (exitCode: number | null, signal: string | null) => {
      clearInterval(tick); clearTimeout(timer); flush(); if (child.pid) live.delete(child.pid)
      res({ exitCode, signal, timedOut })
    }
    child.on('error', (e) => { bufs.stderr += `spawn failed: ${e.message}\n`; fin(127, null) })
    child.on('spawn', () => o.onStarted?.())
    // 'close' (not 'exit') so all stdio has been drained
    child.on('close', (code, signal) => fin(code, signal))
  })
  return { done, cancel: kill }
}
