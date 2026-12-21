import { spawn } from 'node:child_process'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { validHost, validUser, type Target } from './hosts.js'

// The one place `ssh` is started. Every destination is validated and follows `--`, so a host string can never become an option.

export interface RunResult { code: number; stdout: string; stderr: string }
export interface RunOpts { input?: Buffer | string; timeoutMs?: number; askpass?: AskpassEnv; batch?: boolean }
/** A runner takes the full argv after `ssh` (tests pass a fake). */
export type Runner = (argv: string[], o?: RunOpts) => Promise<RunResult>
export interface AskpassEnv { script: string; env: Record<string, string> }

/** `-p`/`-l` options, validated. */
export const targetOpts = (t: Target): string[] => {
  if (!validHost(t.host) || (t.user && !validUser(t.user)) || (t.port !== undefined && !(Number.isInteger(t.port) && t.port > 0 && t.port < 65536))) throw new Error('That is not a valid SSH destination.')
  return [...(t.port ? ['-p', String(t.port)] : []), ...(t.user ? ['-l', t.user] : [])]
}
/** The destination part of an ssh command line: options, then `--` so the host can never read as an option. */
export const targetArg = (t: Target): string[] => [...targetOpts(t), '--', t.host]

/** Shared options. `shared` reuses one authenticated connection (ControlMaster) for the add, update and probe commands; a tunnel runs on its own connection. */
export function baseArgs(controlDir: string, batch: boolean, shared: boolean): string[] {
  return [
    '-o', `BatchMode=${batch ? 'yes' : 'no'}`, '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
    '-o', 'StrictHostKeyChecking=ask', '-o', 'NumberOfPasswordPrompts=3',
    ...(shared ? ['-o', 'ControlMaster=auto', '-o', `ControlPath=${controlDir}/%C`, '-o', 'ControlPersist=10m'] : ['-o', 'ControlMaster=no', '-o', 'ControlPath=none']),
  ]
}

export function realRunner(controlDir: string): Runner {
  return (argv, o = {}) => new Promise((resolve) => {
    mkdirSync(controlDir, { recursive: true, mode: 0o700 })
    const env = { ...process.env, ...(o.askpass ? { ...o.askpass.env, SSH_ASKPASS: o.askpass.script, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: process.env.DISPLAY || ':0' } : {}) }
    const p = spawn('ssh', argv, { env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] }) // detached = no controlling terminal, so ssh uses SSH_ASKPASS instead of /dev/tty
    let stdout = '', stderr = ''
    const t = setTimeout(() => { try { process.kill(-p.pid!) } catch { p.kill() } }, o.timeoutMs ?? 120_000)
    p.stdout.on('data', (d) => { if (stdout.length < 1e6) stdout += d })
    p.stderr.on('data', (d) => { if (stderr.length < 1e6) stderr += d })
    p.on('error', (e) => { clearTimeout(t); resolve({ code: 127, stdout, stderr: stderr + e.message }) })
    p.on('close', (code) => { clearTimeout(t); resolve({ code: code ?? 1, stdout, stderr }) })
    p.stdin.on('error', () => {})
    p.stdin.end(o.input)
  })
}

/** Run `cmd` (a POSIX shell script) on the target. */
export const exec = (run: Runner, controlDir: string, t: Target, cmd: string, o: RunOpts = {}): Promise<RunResult> =>
  run([...baseArgs(controlDir, o.batch ?? !o.askpass, true), ...targetArg(t), cmd], o)

/** The first line of ssh's stderr that explains a failure, without the banner noise. */
export const sshError = (r: RunResult): string => {
  const line = r.stderr.split('\n').map((l) => l.trim()).filter((l) => l && !/^(Warning: Permanently added|\*\*)/.test(l)).pop()
  return line ?? `ssh exited ${r.code}`
}

/** The helper ssh calls for a password or host-key question. It asks this server over loopback with a one-run secret, so nothing sensitive sits in argv. */
export function writeAskpass(dir: string, port: number): { script: string; envFor(id: string): Record<string, string>; secret: string } {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const secret = randomBytes(24).toString('hex')
  const js = join(dir, 'askpass.mjs'), script = join(dir, 'askpass.sh')
  writeFileSync(js, `const [,, prompt = ''] = process.argv
try {
  const r = await fetch('http://127.0.0.1:' + process.env.BH_ASKPASS_PORT + '/api/ssh/askpass', { method: 'POST', headers: { 'content-type': 'application/json', 'x-askpass-secret': process.env.BH_ASKPASS_SECRET }, body: JSON.stringify({ id: process.env.BH_ASKPASS_ID, prompt, confirm: process.env.SSH_ASKPASS_PROMPT === 'confirm' }), signal: AbortSignal.timeout(200000) })
  if (!r.ok) process.exit(1)
  process.stdout.write(((await r.json()).value ?? '') + '\\n')
} catch { process.exit(1) }
`, { mode: 0o600 })
  writeFileSync(script, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath.replace(/(["\\$`])/g, '\\$1')}" "${js}" "$@"\n`)
  chmodSync(script, 0o700)
  return { script, secret, envFor: (id) => ({ BH_ASKPASS_PORT: String(port), BH_ASKPASS_SECRET: secret, BH_ASKPASS_ID: id }) }
}

export interface Prompt { id: string; envId: string; host: string; text: string; kind: 'password' | 'confirm'; expiresAt: number }
export const PROMPT_TTL_MS = 3 * 60_000 // T3's 3 minutes

/** Questions ssh asked the owner, waiting for an answer (or the timeout). In memory only: an answer is a password. */
export class Prompts {
  private cur = new Map<string, Prompt & { done(v: string | null): void }>()
  constructor(private now: () => number = Date.now, private ttl = PROMPT_TTL_MS) {}
  ask(envId: string, host: string, text: string, confirm: boolean): Promise<string | null> {
    const id = randomBytes(8).toString('hex')
    const kind = confirm || /\(yes\/no/i.test(text) ? 'confirm' : 'password'
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.answer(id, null), this.ttl)
      this.cur.set(id, { id, envId, host, text: text.slice(0, 500), kind, expiresAt: this.now() + this.ttl, done: (v) => { clearTimeout(timer); resolve(v) } })
    })
  }
  /** `null` cancels. A confirm answer is `yes` or `no` only. */
  answer(id: string, value: string | null): boolean {
    const p = this.cur.get(id)
    if (!p) return false
    this.cur.delete(id)
    p.done(value === null ? null : p.kind === 'confirm' ? (value === 'yes' ? 'yes' : 'no') : value)
    return true
  }
  /** What the UI shows: never the answer, and the text is ssh's own. */
  list(): Prompt[] { return [...this.cur.values()].map(({ done: _d, ...p }) => p) }
  cancelFor(envId: string): void { for (const p of [...this.cur.values()]) if (p.envId === envId) this.answer(p.id, null) }
}
