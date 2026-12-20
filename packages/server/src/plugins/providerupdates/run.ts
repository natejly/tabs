import { execFile, spawn } from 'node:child_process'
import { childEnv } from '../claude-code/term.js'
import { killGroup } from '../codex-cli/cli.js'
import type { Plan } from './catalog.js'

export interface Exec { (plan: Pick<Plan, 'argv' | 'script'>, o: { onLine(l: string): void; signal: AbortSignal; timeoutMs?: number }): Promise<{ code: number | null }> }

/** Runs an installer or updater, streaming its output a line at a time. Cancel (the signal) and the deadline kill the whole process group, since an installer pipes curl into bash. */
export const exec: Exec = (plan, { onLine, signal, timeoutMs = 15 * 60_000 }) => new Promise((resolve) => {
  const [cmd, args] = plan.script ? ['/bin/sh', ['-c', plan.script]] as const : [plan.argv![0]!, plan.argv!.slice(1)] as const
  let child
  try { child = spawn(cmd, args, { detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv() as NodeJS.ProcessEnv }) } catch (e) { onLine(String((e as Error).message)); return resolve({ code: null }) }
  let tail = ''
  const feed = (b: Buffer) => { tail += b.toString(); const lines = tail.split(/\r?\n|\r/); tail = lines.pop() ?? ''; for (const l of lines) if (l.trim()) onLine(l.slice(0, 400)) }
  child.stdout!.on('data', feed); child.stderr!.on('data', feed)
  const kill = () => { if (child.pid) killGroup(child.pid) }
  const timer = setTimeout(kill, timeoutMs)
  signal.addEventListener('abort', kill, { once: true })
  child.on('error', (e) => { onLine(e.message); clearTimeout(timer); resolve({ code: null }) }) // not installed (ENOENT)
  child.on('close', (code) => { clearTimeout(timer); signal.removeEventListener('abort', kill); if (tail.trim()) onLine(tail.slice(0, 400)); resolve({ code }) })
})

/** `<bin> --version`, read-only. SIGKILL on the deadline: a hung CLI ignores SIGTERM. */
export const versionOf = (bin: string): Promise<string | undefined> => new Promise((resolve) => {
  execFile(bin, ['--version'], { timeout: 5000, killSignal: 'SIGKILL', env: childEnv() as NodeJS.ProcessEnv, maxBuffer: 64 * 1024 }, (err, out) => resolve(err ? undefined : String(out).trim().split('\n')[0]))
})
