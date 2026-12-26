import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { promisify } from 'node:util'

/** Listening-port discovery for the details panel's Servers section (T3's PortScanner): `lsof` lists listeners, `ps -E` (macOS) or /proc/<pid>/environ (Linux) shows each one's launch environment, and a listener belongs to a session when that environment carries BOATHOUSE_CC_SESSION=<id> (set in the SDK query env, so everything the agent starts inherits it). */
export interface Listener { pid: number; command: string; port: number }
export interface SessionPort { port: number; pid: number; process: string }

export const MARKER = 'BOATHOUSE_CC_SESSION'

/** lsof prints non-printable bytes as \xHH (a space in "Tabs Helper" is \x20). */
const unescape = (s: string): string => s.replace(/\\x([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))

/** `lsof -nP -iTCP -sTCP:LISTEN -F pcn`: `p<pid>`, `c<command>`, then one `n<addr>:<port>` per socket. One entry per pid and port (IPv4 and IPv6 listeners of one server are one row). */
export function parseLsof(out: string): Listener[] {
  const res: Listener[] = []
  const seen = new Set<string>()
  let pid = 0, command = ''
  for (const line of out.split('\n')) {
    const v = line.slice(1)
    if (line[0] === 'p') { pid = Number(v) || 0; command = '' }
    else if (line[0] === 'c') command = unescape(v)
    else if (line[0] === 'n' && pid) {
      const port = Number(/:(\d{1,5})$/.exec(v)?.[1])
      if (!port || seen.has(`${pid}:${port}`)) continue
      seen.add(`${pid}:${port}`)
      res.push({ pid, command, port })
    }
  }
  return res
}

/** `ps -E -ww -p <pids> -o pid=,command=`: the command line is followed by the environment, so the marker appears as a word. pid -> session id (only pids that carry it). */
export function parseEnvPs(out: string): Map<number, string> {
  const m = new Map<number, string>()
  for (const line of out.split('\n')) {
    const pid = Number(/^\s*(\d+)\s/.exec(line)?.[1])
    const id = new RegExp(`(?:^|\\s)${MARKER}=(\\S+)`).exec(line)?.[1]
    if (pid && id) m.set(pid, id)
  }
  return m
}

/** /proc/<pid>/environ: NUL-separated, so only a whole variable counts (procps `ps` has no -E). */
export const parseEnviron = (environ: string): string | undefined => environ.split('\0').find((v) => v.startsWith(`${MARKER}=`))?.slice(MARKER.length + 1) || undefined

/** `ps -axo pid=,ppid=`: pid -> parent pid. */
export function parsePpid(out: string): Map<number, number> {
  const m = new Map<number, number>()
  for (const line of out.split('\n')) { const [a, b] = line.trim().split(/\s+/).map(Number); if (a && Number.isInteger(b)) m.set(a, b) }
  return m
}
/** True when `pid` is `root` or one of its descendants. The env marker is only text any process (or an argv word) can carry, so a claim also has to sit under our own process tree. ponytail: a daemonised server re-parents to launchd and is then not listed (fails closed). */
export function descends(pid: number, root: number, parent: Map<number, number>): boolean {
  for (let p = pid, n = 0; p > 1 && n < 64; p = parent.get(p) ?? 0, n++) if (p === root) return true
  return false
}

/** The app's own server is never a preview of the session's work (an agent that runs or probes Boathouse itself would otherwise offer the owner's own app). */
export const notOwn = (ports: SessionPort[], own: number): SessionPort[] => ports.filter((p) => p.port !== own)

/** The session's listeners, sorted by port. */
export function attribute(listeners: Listener[], owners: Map<number, string>, sessionId: string): SessionPort[] {
  return listeners.filter((l) => owners.get(l.pid) === sessionId).map((l) => ({ port: l.port, pid: l.pid, process: l.command })).sort((a, b) => a.port - b.port)
}

export const io = {
  platform: process.platform as NodeJS.Platform,
  // Our own processes only: another user's environment is not ours to read, even when this server could.
  environ: async (pid: number): Promise<string> => {
    try {
      if ((await stat(`/proc/${pid}`)).uid !== process.getuid?.()) return ''
      return await readFile(`/proc/${pid}/environ`, 'utf8')
    } catch { return '' } // gone, or not readable
  },
  run: async (file: string, args: string[]): Promise<string> => {
    try { return String((await promisify(execFile)(file, args, { timeout: 5000, maxBuffer: 1024 * 1024 })).stdout) } catch (e) { return String((e as { stdout?: unknown }).stdout ?? '') } // lsof exits 1 when it finds nothing
  },
}

const TTL = 2500
let last: { at: number; listeners: Listener[] } | undefined
let tree = new Map<number, number>()
let envOf = new Map<number, string | null>() // per pid while it listens: a process's environment never changes
/** Every poll within TTL shares one scan, and nothing runs while no client asks (the route is the only caller). ponytail: macOS and Linux; Windows has no lsof. */
export async function sessionPorts(sessionId: string, root: number = process.pid): Promise<SessionPort[]> {
  if (!last || Date.now() - last.at > TTL) {
    const listeners = parseLsof(await io.run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-F', 'pcn']))
    const alive = new Set(listeners.map((l) => l.pid))
    envOf = new Map([...envOf].filter(([p]) => alive.has(p)))
    const fresh = [...alive].filter((p) => !envOf.has(p))
    if (fresh.length && io.platform === 'linux') {
      for (const p of fresh) envOf.set(p, parseEnviron(await io.environ(p)) ?? null)
    } else if (fresh.length) {
      const got = parseEnvPs(await io.run('ps', ['-E', '-ww', '-p', fresh.join(','), '-o', 'pid=,command=']))
      for (const p of fresh) envOf.set(p, got.get(p) ?? null)
    }
    tree = parsePpid(await io.run('ps', ['-axo', 'pid=,ppid=']))
    last = { at: Date.now(), listeners }
  }
  const owners = new Map<number, string>()
  for (const [p, id] of envOf) if (id && descends(p, root, tree)) owners.set(p, id)
  return attribute(last.listeners, owners, sessionId)
}

/** The owner's Stop on a server row. A fresh scan must still show that pid listening on that port for this session, so a stale row cannot end something else. */
export async function stopServer(sessionId: string, pid: number, port: number, root: number = process.pid): Promise<boolean> {
  last = undefined
  envOf = new Map()
  if (pid === root || !(await sessionPorts(sessionId, root)).some((p) => p.pid === pid && p.port === port)) return false
  try { process.kill(pid, 'SIGTERM') } catch { return false }
  last = undefined
  return true
}
