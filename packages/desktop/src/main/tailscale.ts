import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { isTailnetBindHost, isTailnetIpv4, type TailnetComputer, type TailscaleStatus } from '@boathouse/protocol'

export const TAILSCALE_APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
const CLIS = ['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale']
const port = () => String(process.env.PORT ?? 4000)
/** Started outside a terminal, the Mac app's binary may open its window instead of answering; this makes it a command. */
const cliEnv = (): NodeJS.ProcessEnv => ({ ...process.env, TAILSCALE_BE_CLI: '1' })

/** The app bundle (matches the running daemon), else `tailscale` on PATH, else the usual install paths. */
export function findCli(env: NodeJS.ProcessEnv = process.env, exists: (p: string) => boolean = existsSync): string | undefined {
  if (exists(TAILSCALE_APP)) return TAILSCALE_APP
  for (const dir of (env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue
    const p = path.join(dir, 'tailscale')
    if (exists(p)) return p
  }
  return CLIS.find((p) => exists(p))
}

/** First 100.64.0.0/10 line of `tailscale ip -4`. */
export function parseIp(stdout: string): string | undefined {
  for (const line of stdout.split(/\r?\n/)) {
    const s = line.trim()
    if (isTailnetIpv4(s)) return s
  }
  return undefined
}

export async function tailscaleIp(): Promise<{ installed: boolean; ip?: string }> {
  const cli = findCli()
  if (!cli) return { installed: false }
  try {
    const ip = parseIp(await run(cli, ['ip', '-4']))
    return ip ? { installed: true, ip } : { installed: true }
  } catch {
    return { installed: true }
  }
}

/** GET http://ip:port/health. Refuses anything outside the tailnet range. */
export async function reachable(ip: string, p = port()): Promise<boolean> {
  if (!isTailnetBindHost(ip)) return false
  try {
    return (await fetch(`http://${ip}:${p}/health`, { signal: AbortSignal.timeout(2000) })).ok
  } catch {
    return false
  }
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

/** Pure: tailscale `status --json` + `serve status --json` -> TailscaleStatus. */
export function parseStatus(statusJson: unknown, serveJson: unknown, p = port()): TailscaleStatus {
  const s = rec(statusJson)
  const connected = s.BackendState === 'Running'
  const dns = rec(s.Self).DNSName
  const selfDnsName = typeof dns === 'string' && dns ? dns.replace(/\.$/, '') : undefined
  const serve = rec(serveJson)
  const funnel = Object.values(rec(serve.AllowFunnel)).some((v) => v === true)
  const proxied = Object.values(rec(serve.Web)).some((w) =>
    Object.values(rec(rec(w).Handlers)).some((h) => {
      const proxy = rec(h).Proxy
      return typeof proxy === 'string' && new RegExp(`:${p}(/|$)`).test(proxy)
    }))
  const out: TailscaleStatus = { installed: true, connected, funnel }
  if (selfDnsName) out.selfDnsName = selfDnsName
  if (proxied && selfDnsName) out.serveUrl = `https://${selfDnsName}`
  return out
}

type Run = (cli: string, args: string[]) => Promise<string>
const run: Run = (cli, args) =>
  new Promise<string>((resolve, reject) =>
    execFile(cli, args, { timeout: 3000, maxBuffer: 8_000_000, env: cliEnv() }, (err, stdout) => (err ? reject(err) : resolve(stdout))))

export async function status(exec: Run = run): Promise<TailscaleStatus> {
  const cli = findCli()
  if (!cli) return { installed: false, connected: false, funnel: false }
  let st: unknown
  try { st = JSON.parse(await exec(cli, ['status', '--json'])) } catch { return { installed: true, connected: false, funnel: false } }
  let sv: unknown = null
  try { sv = JSON.parse(await exec(cli, ['serve', 'status', '--json'])) } catch { /* no serveUrl */ }
  return parseStatus(st, sv)
}

export interface Peer { name: string; os: string; online: boolean; ip: string; dns?: string }
const COMPUTER_OS = new Set(['macOS', 'linux', 'windows'])

/** Pure: the owner's other computers in `status --json`. Phones, and machines other people shared in, are left out; a tagged machine (a server) has no user and stays. */
export function parsePeers(statusJson: unknown): Peer[] {
  const s = rec(statusJson)
  if (s.BackendState !== 'Running') return []
  const me = rec(s.Self).UserID
  const out: Peer[] = []
  for (const v of Object.values(rec(s.Peer))) {
    const p = rec(v)
    const ip = (Array.isArray(p.TailscaleIPs) ? p.TailscaleIPs : []).find((x): x is string => typeof x === 'string' && isTailnetIpv4(x))
    const tagged = Array.isArray(p.Tags) && p.Tags.length > 0
    if (!ip || typeof p.OS !== 'string' || !COMPUTER_OS.has(p.OS) || p.ShareeNode === true || (!tagged && (me === undefined || p.UserID !== me))) continue
    const dns = typeof p.DNSName === 'string' && p.DNSName ? p.DNSName.replace(/\.$/, '') : undefined
    out.push({ name: dns?.split('.')[0] || String(p.HostName || ip), os: p.OS, online: p.Online === true, ip, ...(dns ? { dns } : {}) })
  }
  return out
}

/** Pure: the tailnet number `status --json` lists for a MagicDNS name. */
export function parseIpOf(statusJson: unknown, name: string): string | undefined {
  const s = rec(statusJson)
  if (s.BackendState !== 'Running') return undefined
  const hit = Object.values(rec(s.Peer)).map(rec).find((p) => typeof p.DNSName === 'string' && p.DNSName.replace(/\.$/, '').toLowerCase() === name.toLowerCase())
  return (Array.isArray(hit?.TailscaleIPs) ? hit.TailscaleIPs : []).find((x): x is string => typeof x === 'string' && isTailnetIpv4(x))
}
/** The tailnet number of a MagicDNS name, from this computer's Tailscale (not DNS). */
export async function ipOf(name: string, exec: Run = run, cli = findCli()): Promise<string | undefined> {
  if (!cli) return undefined
  try { return parseIpOf(JSON.parse(await exec(cli, ['status', '--json'])), name) } catch { return undefined }
}

const answers = async (url: string): Promise<boolean> => {
  try {
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(2500), redirect: 'error' })
    return r.ok && rec(await r.json()).ok === true
  } catch { return false }
}

/** Does the server at this tailnet address pair the owner's computers without a code? */
const pairsAlone = async (url: string): Promise<boolean> => {
  try { return rec(await (await fetch(`${url}/pair/tailnet`, { signal: AbortSignal.timeout(2500), redirect: 'error' })).json()).on === true } catch { return false }
}

/** The owner's other computers, ones with a Tabs that answers first. Only /health is asked, and no token is sent. `known`: the servers already in the list, with their addresses. */
export async function computers(known: readonly { id: string; urls: readonly string[] }[] = [], d: { run?: Run; cli?: string; answers?: (url: string) => Promise<boolean>; auto?: (url: string) => Promise<boolean> } = {}): Promise<TailnetComputer[]> {
  const cli = d.cli ?? findCli()
  if (!cli) return []
  let peers: Peer[]
  try { peers = parsePeers(JSON.parse(await (d.run ?? run)(cli, ['status', '--json']))) } catch { return [] }
  const ask = d.answers ?? answers
  const list = await Promise.all(peers.map(async (p): Promise<TailnetComputer> => {
    const urls = [...(p.dns ? [`https://${p.dns}`] : []), `http://${p.ip}:4000`] // `tailscale serve`, then the listener "Let other computers use this server" opens
    const ok = p.online ? await Promise.all(urls.map(ask)) : []
    const direct = urls.at(-1)!
    const auto = !!ok.at(-1) && await (d.auto ?? pairsAlone)(direct) // only the direct address: behind `tailscale serve` the server cannot see whose computer asks
    const url = auto ? direct : urls.find((_, i) => ok[i])
    const mine = known.find((k) => k.urls.some((u) => urls.includes(u)))
    return { name: p.name, os: p.os, online: p.online, ...(url ? { url } : {}), ...(mine ? { paired: true, backendId: mine.id } : {}), ...(auto ? { auto } : {}) }
  }))
  const rank = (c: TailnetComputer) => (c.url ? 0 : c.online ? 1 : 2)
  return list.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

export interface ServeDeps { spawn?: typeof spawn; run?: Run; cli?: string; timeoutMs?: number }
const clean = (t: string) => t.split(/\r?\n/).filter((l) => !/client version .* != tailscaled server version/i.test(l)).join('\n').trim()

/** Runs a serve command. Kills the child on timeout. */
function runServe(cli: string, args: string[], d: ServeDeps): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve, reject) => {
    const child = (d.spawn ?? spawn)(cli, args, { env: cliEnv() })
    let out = ''
    let done = false
    const finish = (fn: () => void) => { if (done) return; done = true; clearTimeout(timer); fn() }
    const timer = setTimeout(() => finish(() => {
      child.kill()
      reject(new Error('Tailscale did not respond. Open the Tailscale app and try again.'))
    }), d.timeoutMs ?? 15000)
    const onData = (b: Buffer | string) => { out += b.toString() }
    child.stdout?.on('data', onData)
    child.stderr?.on('data', onData)
    child.on('error', (e) => finish(() => reject(e)))
    child.on('close', (code) => finish(() => resolve({ code, out })))
  })
}

/** `tailscale serve --https=443 off`: for a computer that turned phone access on before Tabs listened on the tailnet itself. */
export async function unserve(p = port(), d: ServeDeps = {}): Promise<TailscaleStatus> {
  const cli = d.cli ?? findCli()
  if (!cli) throw new Error('Tailscale is not installed')
  const r = await runServe(cli, ['serve', '--https=443', 'off'], d)
  const st = await status(d.run)
  if (r.code !== 0 && st.serveUrl) throw new Error(clean(r.out) || `tailscale serve exited with code ${r.code}`)
  return st
}
