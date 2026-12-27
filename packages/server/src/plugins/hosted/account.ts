// The one way a `tabs-server` command that runs as root works on the server's data: as the server's own account, never as root.
// That account owns /var/lib/tabs and /home/tabs. If it were taken over it could put a link there, and root would write or read through the link.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

export const ACCOUNT = 'tabs'
const SETPRIV = '/usr/bin/setpriv'
const KILL_AFTER_MS = 5_000
/** What the program wrote last may still be under way when it has ended. */
const LAST_OUTPUT_MS = 1_000

export interface Account { name: string; uid: number; gid: number; home: string }
export interface AsOpts {
  /** Default: `/`. Root's own folder may be closed to the account. */
  cwd?: string
  /** Added to a clean environment. Nothing of the caller's is passed on. */
  env?: Record<string, string>
  input?: string | Buffer
  timeoutMs?: number
  /** Each of stdout and stderr. More ends the program. */
  maxBytes?: number
  account?: Account
}

/** The program ended badly. `message` ends with the last of what it wrote to stderr. */
export class AccountError extends Error {
  constructor(message: string, readonly code: number | null, readonly stdout: string, readonly stderr: string) { super(message) }
}

export function findAccount(name = ACCOUNT, passwd = readFileSync('/etc/passwd', 'utf8')): Account {
  const row = passwd.split('\n').map((l) => l.split(':')).find((f) => f[0] === name)
  const uid = Number(row?.[2] || NaN), gid = Number(row?.[3] || NaN)
  if (!row || !Number.isInteger(uid) || !Number.isInteger(gid)) throw new Error(`There is no account "${name}" on this computer. Run setup.sh first.`)
  if (uid === 0 || gid === 0) throw new Error(`The account "${name}" is root under another name, so nothing is run as it.`)
  return { name, uid, gid, home: row[5] || '/' }
}

/** What to start so that `file` runs as `a`: itself when we already are that account, through setpriv when we are root. Anyone else is refused. */
export function commandAs(a: Account, file: string, args: readonly string[], uid = process.getuid?.()): { file: string; args: string[] } {
  if (!path.isAbsolute(file)) throw new Error(`Name the program in full: ${file}`) // never looked up on a path
  if (uid === a.uid) return { file, args: [...args] }
  if (uid !== 0) throw new Error('Run this with sudo.')
  return { file: SETPRIV, args: ['--reuid', String(a.uid), '--regid', String(a.gid), '--clear-groups', '--no-new-privs', '--inh-caps=-all', '--bounding-set=-all', '--', file, ...args] }
}

/**
 * Runs a program as the server's account and returns what it wrote. Rejects with an `AccountError` when it ends with anything but 0.
 * Waits for the program, not for what it leaves behind: a process that made a session of its own gets no signal from us, and can hold the output open for as long as it lives.
 */
export function asTabs(file: string, args: readonly string[], o: AsOpts = {}): Promise<{ stdout: string; stderr: string }> {
  const a = o.account ?? findAccount()
  const cmd = commandAs(a, file, args)
  const max = o.maxBytes ?? 16 * 1024 * 1024
  return new Promise((resolve, reject) => {
    const child = spawn(cmd.file, cmd.args, {
      cwd: o.cwd ?? '/',
      env: { HOME: a.home, USER: a.name, LOGNAME: a.name, SHELL: '/bin/sh', LANG: 'C.UTF-8', PATH: '/usr/local/bin:/usr/bin:/bin', ...o.env },
      detached: true, // a session of its own: no way to type into root's terminal, and one signal reaches everything it started
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    let ended: string | undefined
    let settled = false
    let code: number | null = null, sig: NodeJS.Signals | null = null
    let timer: NodeJS.Timeout | undefined, hard: NodeJS.Timeout | undefined, last: NodeJS.Timeout | undefined
    const signal = (s: NodeJS.Signals) => { try { process.kill(-child.pid!, s) } catch { /* already gone */ } }
    const end = (why: string) => {
      if (ended) return
      ended = why
      signal('SIGTERM')
      hard = setTimeout(() => { signal('SIGKILL'); settleSoon() }, KILL_AFTER_MS)
    }
    if (o.timeoutMs) timer = setTimeout(() => end(`did not finish in ${Math.round(o.timeoutMs! / 1000)} s`), o.timeoutMs)
    const read = (s: NodeJS.ReadableStream): (() => string) => {
      const parts: Buffer[] = []
      let n = 0
      s.on('data', (b: Buffer) => { n += b.length; if (n > max) return end(`wrote more than ${max} bytes`); parts.push(b) })
      return () => Buffer.concat(parts).toString('utf8')
    }
    const stdout = read(child.stdout), stderr = read(child.stderr)
    const done = () => {
      if (settled) return false
      for (const t of [timer, hard, last]) clearTimeout(t)
      return settled = true
    }
    const settle = () => {
      if (!done()) return
      if (ended) signal('SIGKILL') // what ignored the first signal
      for (const s of [child.stdin, child.stdout, child.stderr]) s.destroy()
      child.unref()
      if (code === 0 && !ended) return resolve({ stdout: stdout(), stderr: stderr() })
      reject(new AccountError([`${path.basename(file)} ${ended ?? (sig ? `was ended by ${sig}` : `ended with ${code}`)}`, stderr().trim().slice(-500)].filter(Boolean).join(': '), code, stdout(), stderr()))
    }
    // setImmediate: after a busy moment the timer comes first, and what is in the pipes is read between the two.
    const settleSoon = () => { last ??= setTimeout(() => setImmediate(settle), LAST_OUTPUT_MS) }
    child.on('error', (e) => { if (done()) reject(new AccountError(`${file} did not start: ${e.message}`, null, '', '')) })
    child.on('exit', (c, s) => {
      code = c; sig = s
      if (ended) return // the rest of its group still has until the second signal
      clearTimeout(timer)
      settleSoon()
    })
    child.on('close', settle)
    child.stdin.on('error', () => { /* it may not read its input */ })
    child.stdin.end(o.input ?? '')
  })
}
