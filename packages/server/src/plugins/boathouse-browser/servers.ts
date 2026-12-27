import { execFileSync } from 'node:child_process'
import { procEnv, type Proc } from '../claude-code/procs.js'

/** A local dev server: something listening on a loopback (or all-interface) TCP port. */
export interface LocalServer { port: number; pid: number; name: string; cwd?: string; /** Started from a terminal or agent under this server. */ ours: boolean }

const SHELLS = new Set(['zsh', 'bash', 'fish', 'sh', 'dash'])
const SYSTEM = /^(ControlCe|rapportd|identitys|WiFiAgent|sharingd|AirPlayXP|Spotify|Dropbox|launchd|mDNSRespon|ssh|sshd|Tailscale|rustdesk|gnome-|kdeconnec|kioworker|xrdp|steam|syncthing|cups|avahi|systemd|discord|slack|firefox|chrome)/i // the second half: Linux's (remote desktop above all, its Stop would cut the owner off)
const base = (c: string) => (c.trimStart().split(/\s+/)[0] ?? '').split('/').pop() ?? ''

/** Parses `lsof -nP -iTCP -sTCP:LISTEN -Fpcn`: p<pid>, c<command>, n<host:port> lines. Only loopback, `*` and `localhost` listeners; ports under 1024 are left out. */
export function parseListeners(out: string): { pid: number; name: string; port: number }[] {
  const rows = new Map<string, { pid: number; name: string; port: number }>()
  let pid = 0, name = ''
  for (const l of out.split('\n')) {
    if (l[0] === 'p') pid = Number(l.slice(1))
    else if (l[0] === 'c') name = l.slice(1)
    else if (l[0] === 'n') {
      const m = /^n(127\.0\.0\.1|\[::1\]|\*|localhost|\[::\]):(\d+)$/.exec(l)
      const port = m ? Number(m[2]) : 0
      if (m && port >= 1024 && pid) rows.set(`${pid}:${port}`, { pid, name, port })
    }
  }
  return [...rows.values()]
}

const ancestors = (t: Proc[], pid: number): Set<number> => {
  const by = new Map(t.map((p) => [p.pid, p])), out = new Set<number>()
  for (let p = by.get(pid); p && !out.has(p.pid); p = by.get(p.ppid)) out.add(p.pid)
  return out
}

/** Listening dev servers, minus this server itself, its own ancestors (the app) and well-known system listeners. Attribution: a listener whose parent chain reaches this server is ours. */
export function listServers(opts: { lsof?: () => string; table?: Proc[]; self?: number; ownPort?: number } = {}): LocalServer[] {
  const self = opts.self ?? process.pid
  const out = (opts.lsof ?? (() => execFileSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], { encoding: 'utf8', timeout: 4000, maxBuffer: 8 << 20 })))
  let raw = ''
  try { raw = out() } catch (e) { raw = (e as { stdout?: string }).stdout ?? '' } // lsof exits 1 when it reads nothing
  const t = opts.table ?? procEnv.table()
  const skip = ancestors(t, self)
  return parseListeners(raw)
    .filter((r) => !skip.has(r.pid) && r.port !== opts.ownPort && !SYSTEM.test(r.name) && !/--remote-debugging|--inspect|mcp/i.test(t.find((p) => p.pid === r.pid)?.command ?? ''))
    .map((r) => ({ ...r, ours: ancestors(t, r.pid).has(self) }))
    .sort((a, b) => a.port - b.port)
}

/** Fills in the folder for each server (lsof per pid, so only for what is shown). */
export const withCwd = (s: LocalServer[]): LocalServer[] => s.map((x) => ({ ...x, cwd: procEnv.cwd(x.pid) }))

/**
 * Stops a listed server by ending its process group. Refuses when `pid` no longer listens on `port`, or when the group is shared with this server, its app,
 * or a shell (a terminal or agent session that would die with it).
 */
export function stopServer(pid: number, port: number, opts: { servers?: LocalServer[]; table?: Proc[]; self?: number; kill?: (pid: number, sig: NodeJS.Signals) => void } = {}): { ok: true } | { ok: false; reason: string } {
  const self = opts.self ?? process.pid
  const t = opts.table ?? procEnv.table()
  if (!(opts.servers ?? listServers({ table: t })).some((s) => s.pid === pid && s.port === port)) return { ok: false, reason: 'That server is no longer running.' }
  const me = t.find((p) => p.pid === pid)
  if (!me?.pgid) return { ok: false, reason: 'Cannot read its process group.' }
  const group = t.filter((p) => p.pgid === me.pgid)
  const protect = ancestors(t, self)
  if (group.some((p) => p.pid === self || protect.has(p.pid) || SHELLS.has(base(p.command).replace(/^-/, ''))))
    return { ok: false, reason: 'It shares a process group with Tabs or a terminal, so stopping it would stop those too.' }
  ;(opts.kill ?? process.kill)(-me.pgid, 'SIGTERM')
  return { ok: true }
}
