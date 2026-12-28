// tabs-daemon: pair this computer with Tabs servers and keep its daemon running. Run through bin/tabs-daemon (any directory, no pnpm).
//   join <url> <code> | join <boathouse://join link>   list   remove <url|number>   status   start   stop   restart   service install|uninstall|status   install-cli
import '@tabs/protocol/envcompat' // first: later modules read env as they load
import { existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, symlinkSync, unlinkSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { SETTINGS_PATHS } from '@tabs/protocol'
import { resolveDataRoot } from '@tabs/protocol/dataroot'
import { normalizePairUrl } from '@tabs/protocol/joinlink'
import { runningDaemon, startDaemon, stopDaemon, waitForDaemon, type RunningDaemon } from './control.js'
import { explain } from './errors.js'
import { enroll, parseTargets, verifyConnected, type JoinResult } from './join.js'
import { checkDevice, describeCheck, loadServers, removeServer, serveRules, serverKey, serversFile, urlKey, type ServerEntry } from './servers.js'
import { protect } from './memprotect.js'
import { installService, serviceInstalled, serviceSpec, uninstallService } from './service.js'
import { sweepRefused } from './supervisor.js'
import { checkoutIO, updateCheckout } from './update.js'
import { readStatus, serverStatus } from './status.js'

export const USAGE = `tabs-daemon: connect this computer to your Tabs servers.

  tabs-daemon join <server> <code>     pair with a server, start the daemon if needed, and confirm it connected
  tabs-daemon join <boathouse://join link>
  tabs-daemon list                     servers this computer has joined, and whether each is connected
  tabs-daemon remove <server|number>   leave a server (the server forgets this computer too)
  tabs-daemon status                   is the daemon running, is the service installed, what each server says
  tabs-daemon start | stop | restart   the background daemon (until the next reboot; see service)
  tabs-daemon service install          run the daemon as a login service (launchd on macOS, systemd on Linux)
  tabs-daemon service uninstall | status
  tabs-daemon service protect [--tailscale] [--ssh] [--undo]   Linux: keep the OOM killer off the daemon (sudo)
  tabs-daemon update                   fast-forward this checkout to origin/build, install, restart; goes back if the daemon does not come up
  tabs-daemon install-cli              put tabs-daemon on your PATH (~/.local/bin)

  <server>  e.g. http://100.99.2.50:4000 (a Tailscale address; "100.99.2.50:4000" works too) or https://host.tailnet.ts.net
  <code>    on the server: Settings > Serving > Let other computers use this server > Add a computer

Options for join:
  --service      no daemon running: install the login service (default when asked and you press enter)
  --start        no daemon running: start one now, without a service
  --no-start     never start anything; just save the server
  --timeout <s>  how long to wait for the connection (default 30)
  --label <name> what the server calls this computer (default: its host name)
Everywhere:
  --data-root <dir>   another data folder (default ~/.boathouse, or TABS_DATA_ROOT)`

export interface Flags { dataRoot: string; explicitRoot: boolean; label: string; timeoutS: number; start?: 'service' | 'start' | 'none'; tailscale?: boolean; ssh?: boolean; undo?: boolean; pos: string[] }

export function parseFlags(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): Flags | { error: string } {
  const f: Flags = { dataRoot: resolveDataRoot(env), explicitRoot: !!(env.TABS_DATA_ROOT || env.GROKBOT_DATA_ROOT), label: hostname(), timeoutS: 30, pos: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--') continue
    if (a === '--label' || a === '--data-root' || a === '--timeout') {
      const v = argv[++i]
      if (!v || v.startsWith('--')) return { error: `${a} needs a value.` }
      if (a === '--label') f.label = v.trim().slice(0, 200) || f.label
      else if (a === '--data-root') { f.dataRoot = resolve(v); f.explicitRoot = true }
      else { const n = Number(v); if (!(n > 0 && n <= 600)) return { error: '--timeout is seconds, 1 to 600.' }; f.timeoutS = n }
    } else if (a === '--service') f.start = 'service'
    else if (a === '--start') f.start = 'start'
    else if (a === '--no-start' || a === '--no-wait') f.start = 'none'
    else if (a === '--tailscale') f.tailscale = true
    else if (a === '--ssh') f.ssh = true
    else if (a === '--undo') f.undo = true
    else if (a === '-h' || a === '--help') f.pos.unshift('help')
    else if (a.startsWith('--')) return { error: `Unknown option ${a}.` }
    else f.pos.push(a)
  }
  return f
}

const out = (s = '') => process.stdout.write(s + '\n')
const err = (s: string) => process.stderr.write(s + '\n')
const ago = (t: number) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h` }
const tabsApp = () => process.platform === 'darwin' && (existsSync('/Applications/Tabs.app') || existsSync(join(homedir(), 'Applications', 'Tabs.app')))
const whoRuns = (d: RunningDaemon) => (d.standalone ? `headless daemon, pid ${d.pid}` : `the Tabs app's daemon, pid ${d.pid}`)

function printJoin(r: JoinResult): void {
  if (r.ok) out(`  ✓ ${r.moved ? 'joined before; saved its new address' : r.already ? 'already joined' : 'joined'}  ${r.url}${r.grant === 'owner' ? ' (full access, like the owner)' : ''}${r.refused ? `; the server did not take the code: ${r.refused}` : ''}`)
  else { out(`  ✗ ${r.url}: ${r.error}`); if (r.hint) out(`    ${r.hint}`) }
}

/** No daemon: what to do (a flag decides; else ask on a terminal; else nothing). */
async function chooseStart(f: Flags): Promise<'service' | 'start' | 'none'> {
  if (f.start) return f.start
  if (!process.stdin.isTTY || !process.stdout.isTTY) return 'none'
  out('\nNo daemon is running on this computer, so nothing can connect yet.')
  out('  1) Install it as a background service: starts at login and after a reboot (recommended)')
  out('  2) Start it now, until the next reboot')
  out('  3) Do nothing now')
  if (tabsApp() && !f.explicitRoot) out('  (Or open the Tabs app: its daemon picks up this server too.)')
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    const a = (await rl.question('Choose [1]: ')).trim()
    return a === '2' ? 'start' : a === '3' ? 'none' : 'service'
  } finally { rl.close() }
}

function howToStart(f: Flags): void {
  const root = f.explicitRoot ? ` --data-root ${f.dataRoot}` : ''
  out('\nThe daemon is not running, so this computer is not connected yet. Start it with one of:')
  out(`  tabs-daemon service install${root}   (starts at login, survives reboots)`)
  out(`  tabs-daemon start${root}             (until the next reboot)`)
  if (tabsApp() && !f.explicitRoot) out('  or open the Tabs app')
}

/** Makes sure a daemon serves this data root: the running one, a (re)started service, or a fresh headless one. */
async function ensureDaemon(f: Flags, how: 'service' | 'start'): Promise<RunningDaemon | null> {
  if (how === 'service') {
    const r = installService(serviceSpec(f.dataRoot))
    out(`\n${r.message}`)
    if (!r.ok) return null
    const d = await waitForDaemon(f.dataRoot, 20_000)
    if (!d) err(`The service did not start a daemon within 20 s. Look at ${serviceSpec(f.dataRoot).logFile}`)
    return d
  }
  const r = await startDaemon(f.dataRoot, f.explicitRoot)
  if (!r.ok) { err(`\nCould not start the daemon: ${r.error}. Log: ${r.log}`); return null }
  out(`\nStarted the daemon (pid ${r.pid}). Log: ${r.log}`)
  return runningDaemon(f.dataRoot)
}

async function cmdJoin(f: Flags): Promise<number> {
  const targets = parseTargets(f.pos.slice(1))
  if ('error' in targets) { err(`${targets.error}\nUsage: tabs-daemon join <server> <code>   (tabs-daemon help for more)`); return 2 }
  out(`Pairing ${targets.length === 1 ? targets[0]!.url : `${targets.length} servers`} as "${f.label}"…`)
  const results = await enroll({ targets, label: f.label, dataRoot: f.dataRoot })
  results.forEach(printJoin)
  const joined = results.filter((r) => r.ok)
  if (!joined.length) return 1
  if (joined.some((r) => r.ok && (!r.already || r.moved))) out(`  saved in ${serversFile(f.dataRoot)}`)

  let d = runningDaemon(f.dataRoot)
  if (!d) {
    const how = await chooseStart(f)
    if (how === 'none') { howToStart(f); return 3 }
    d = await ensureDaemon(f, how)
    if (!d) return 1
  } else out(`\nDaemon: running (${whoRuns(d)}); it picks up the new server within a few seconds.`)

  out(`Waiting up to ${f.timeoutS}s for the connection…`)
  const servers = loadServers(f.dataRoot)
  let allOk = results.every((r) => r.ok)
  for (const r of joined) {
    const token = servers.find((e) => urlKey(e.url) === urlKey(r.url))?.deviceToken
    if (!token) { out(`  ✗ ${r.url}: missing from ${serversFile(f.dataRoot)}`); allOk = false; continue }
    const v = await verifyConnected({ dataRoot: f.dataRoot, url: r.url, token, timeoutMs: f.timeoutS * 1000 })
    if (v.ok) {
      out(`  ✓ connected  ${r.url}${v.serverOnline === true ? ' (the server lists this computer as online)' : ''}`)
      continue
    }
    allOk = false
    if (v.reason === 'no-daemon') { out(`  ✗ ${r.url}: the daemon stopped. Check ${join(f.dataRoot, 'logs')}`); continue }
    out(`  ✗ ${r.url}: ${v.reason === 'rejected' ? 'the server rejected this computer' : 'not connected yet'}${v.error ? ` (${v.error})` : ''}`)
    if (v.hint) out(`    ${v.hint}`)
    if (v.reason === 'timeout' && d.standalone) out(`    Daemon log: ${serviceInstalled(serviceSpec(f.dataRoot)) ? serviceSpec(f.dataRoot).logFile : join(f.dataRoot, 'logs', 'daemon.log')}`)
  }
  if (allOk) out(`\nDone. On the server, this computer is listed in Settings > Serving > Paired devices and can run tools (host_shell and the rest) and coding sessions.`)
  return allOk ? 0 : 1
}

function describeLine(f: Flags, e: ServerEntry, d: RunningDaemon | null): string {
  if (!d) return 'daemon not running'
  const st = readStatus(f.dataRoot)
  if (!st || st.pid !== d.pid) return 'daemon running (no status: an older daemon?)'
  const s = serverStatus(st, e.url) ?? loadServers(f.dataRoot).filter((x) => x.deviceToken === e.deviceToken).map((x) => serverStatus(st, x.url)).find(Boolean) // one server joined at two addresses has one line there
  if (!s) return 'not served yet (the daemon re-reads the list every few seconds)'
  if (s.state === 'connected') return `connected ${ago(s.connectedAt ?? s.since)} ago`
  if (s.state === 'connecting') return 'connecting…'
  const hint = s.error ? explain(s.error, e.url) : undefined
  return `not connected: ${s.error ?? 'unknown'} (since ${ago(s.since)} ago)${hint ? `\n       ${hint}` : ''}`
}

async function cmdList(f: Flags): Promise<number> {
  const all = loadServers(f.dataRoot)
  if (!all.length) { out(`No servers joined yet (${serversFile(f.dataRoot)}).\nJoin one: tabs-daemon join <server> <code>`); return 0 }
  const d = runningDaemon(f.dataRoot)
  const st = d ? readStatus(f.dataRoot) : null
  // A daemon that writes no status (the Tabs app's, before an update) says nothing here; the server still knows whether it connected.
  const ask = !!d && (!st || st.pid !== d.pid)
  const checks = ask ? await Promise.all(all.map((e) => checkDevice(e.url, e.deviceToken))) : []
  all.forEach((e, i) => {
    out(`${i + 1}. ${e.url}${e.label ? `  "${e.label}"` : ''}${e.source === 'desktop' ? '  (added by the Tabs app)' : ''}`)
    out(`     ${ask ? `daemon running; the server ${describeCheck(checks[i]!)}` : describeLine(f, e, d)}`)
  })
  return 0
}

/** What `sweepRefused` says, for a person: it logs one line per session it ends. */
const stopped = (): void => { out('Stopped a coding session that was still running here for a server that may no longer use this computer.') }

async function cmdRemove(f: Flags): Promise<number> {
  const which = f.pos[1]
  if (!which || f.pos.length > 2) { err('remove needs one server address or its number from `tabs-daemon list`.'); return 2 }
  const all = loadServers(f.dataRoot)
  const there = all.filter((x) => urlKey(x.url) === urlKey(normalizePairUrl(which) ?? which))
  const e = /^\d+$/.test(which) ? all[Number(which) - 1] : there.find((x) => x.source !== 'desktop') ?? there[0]
  if (!e) { err(`No joined server matches "${which}". See: tabs-daemon list`); return 1 }
  if (e.source === 'desktop') { err(`${e.url} was added by the Tabs app on this computer; remove it there (${SETTINGS_PATHS.serving}).`); return 1 }
  removeServer(f.dataRoot, e.url) // first: the daemon drops the connection within a few seconds
  out(`Removed ${e.url} from ${serversFile(f.dataRoot)}.`)
  const still = all.find((x) => x.source !== 'desktop' && x.deviceToken === e.deviceToken && urlKey(x.url) !== urlKey(e.url))
  if (still) { out(`This server is still joined at ${still.url}. To leave it, remove that address too.`); return 0 }
  if (!runningDaemon(f.dataRoot)) { // nobody else ends its coding sessions, which outlive the daemon
    const at = new Set([e.url, ...(e.was ?? [])].map(serverKey)), may = serveRules(f.dataRoot)
    await sweepRefused(f.dataRoot, stopped, (r) => !r.bid && at.has(serverKey(r.srv)) && !may({ url: r.srv, own: true })).catch((x) => err((x as Error).message))
  }
  try {
    const r = await fetch(`${e.url}/api/devices/me`, { method: 'DELETE', headers: { authorization: `Bearer ${e.deviceToken}` }, signal: AbortSignal.timeout(10_000) })
    await r.body?.cancel().catch(() => {})
    out(r.ok ? 'The server forgot this computer.' : r.status === 401 ? 'The server had already forgotten this computer.' : `The server said HTTP ${r.status}; remove this computer there in Settings > Serving > Paired devices.`)
  } catch { out(`Could not reach ${e.url} to tell it; remove this computer there in Settings > Serving > Paired devices.`) }
  return 0
}

async function cmdStatus(f: Flags): Promise<number> {
  const d = runningDaemon(f.dataRoot)
  const spec = serviceSpec(f.dataRoot)
  out(`Data folder: ${f.dataRoot}`)
  out(`Daemon:      ${d ? `running (${whoRuns(d)}, up ${ago(d.startedAt)})` : 'not running'}`)
  out(`Service:     ${serviceInstalled(spec) ? `installed (${spec.label}); log ${spec.logFile}` : 'not installed (tabs-daemon service install)'}`)
  const all = loadServers(f.dataRoot)
  if (!all.length) { out('Servers:     none joined yet'); return d ? 0 : 1 }
  out('Servers:')
  const checks = await Promise.all(all.map((e) => checkDevice(e.url, e.deviceToken)))
  all.forEach((e, i) => {
    const c = checks[i]!
    out(`  ${i + 1}. ${e.url}${e.label ? `  "${e.label}"` : ''}`)
    out(`       here:   ${describeLine(f, e, d)}`)
    const hint = !c.ok && c.status !== 401 && c.status !== 403 ? explain(c.error, e.url) : undefined
    out(`       server: ${describeCheck(c)}${hint ? ` ${hint}` : ''}`)
  })
  if (!d) howToStart(f)
  return d && checks.every((c) => c.ok) ? 0 : 1
}

async function cmdService(f: Flags): Promise<number> {
  const spec = serviceSpec(f.dataRoot)
  const sub = f.pos[1] ?? 'status'
  if (sub === 'install') {
    if (nothingToServe(f)) return nothing(f)
    const r = installService(spec)
    out(r.message)
    if (!r.ok) return 1
    const d = await waitForDaemon(f.dataRoot, 20_000)
    out(d ? `Daemon running (${whoRuns(d)}).` : `No daemon came up within 20 s; see ${spec.logFile}`)
    return d ? 0 : 1
  }
  if (sub === 'uninstall') { const r = uninstallService(spec); out(r.message); return r.ok ? 0 : 1 }
  if (sub === 'status') { out(serviceInstalled(spec) ? `Installed: ${spec.label}. Log: ${spec.logFile}` : 'Not installed.'); return 0 }
  if (sub === 'protect') { const r = protect({ tailscale: f.tailscale, ssh: f.ssh, undo: f.undo }); (r.ok ? out : err)(r.message); return r.ok ? 0 : 1 }
  err(`Unknown: service ${sub}. Use install, uninstall or status.`)
  return 2
}

/** A daemon with no server to serve exits at once (a service would restart it forever): say so instead. */
const nothingToServe = (f: Flags): boolean => !loadServers(f.dataRoot).length && !existsSync(join(f.dataRoot, 'server.json'))
async function nothing(f: Flags): Promise<number> {
  if (!runningDaemon(f.dataRoot)) await sweepRefused(f.dataRoot, stopped).catch(() => {}) // the daemon that would is not started
  err('Nothing to serve yet: no server is joined. Join one first: tabs-daemon join <server> <code>')
  return 1
}

async function cmdStart(f: Flags): Promise<number> {
  const d = runningDaemon(f.dataRoot)
  if (d) { out(`Already running (${whoRuns(d)}).`); return 0 }
  if (nothingToServe(f)) return nothing(f)
  const spec = serviceSpec(f.dataRoot)
  if (serviceInstalled(spec)) return cmdService({ ...f, pos: ['service', 'install'] }) // restart the service rather than race it with a second daemon
  return (await ensureDaemon(f, 'start')) ? 0 : 1
}

async function cmdRestart(f: Flags): Promise<number> {
  const spec = serviceSpec(f.dataRoot)
  if (serviceInstalled(spec)) return cmdService({ ...f, pos: ['service', 'install'] })
  const s = await stopDaemon(f.dataRoot)
  if (!s.ok) { err(s.message); return 1 }
  return cmdStart(f)
}

async function cmdUpdate(f: Flags): Promise<number> {
  const io = checkoutIO(async () => (await cmdRestart(f)) === 0 && !!(await waitForDaemon(f.dataRoot, 20_000)), out)
  if ('error' in io) { err(io.error); return 1 }
  const r = await updateCheckout(io)
  if (r.kind === 'current') out(`Already up to date (${r.head.slice(0, 9)}).`)
  else if (r.kind === 'updated') out(`Updated ${r.from.slice(0, 9)} -> ${r.to.slice(0, 9)}; the daemon is running.`)
  else if (r.kind === 'rolled-back') err(`The daemon did not come back on ${r.to.slice(0, 9)}; went back to ${r.from.slice(0, 9)}.`)
  else err(r.reason)
  return r.kind === 'current' || r.kind === 'updated' ? 0 : 1
}

/** Links bin/tabs-daemon into ~/.local/bin so it runs from any folder. */
export function installCli(home = homedir(), pathEnv = process.env.PATH ?? ''): { ok: boolean; message: string } {
  const target = fileURLToPath(new URL('../../../bin/tabs-daemon', import.meta.url))
  const dir = join(home, '.local', 'bin'), link = join(dir, 'tabs-daemon')
  mkdirSync(dir, { recursive: true })
  let cur: string | undefined // undefined: nothing there; '': a real file
  try { cur = lstatSync(link).isSymbolicLink() ? readlinkSync(link) : '' } catch { /* none */ }
  if (cur === '') return { ok: false, message: `${link} exists and is not a link; remove it first.` }
  if (cur !== target) { if (cur !== undefined) unlinkSync(link); symlinkSync(target, link) }
  const onPath = pathEnv.split(delimiter).some((p) => resolve(p) === resolve(dir))
  return { ok: true, message: `${link} -> ${target}${onPath ? '' : `\n${dir} is not on your PATH. Add this to ~/.zshrc or ~/.bashrc:\n  export PATH="$HOME/.local/bin:$PATH"`}` }
}

export async function main(argv: readonly string[]): Promise<number> {
  if (Number(process.versions.node.split('.')[0]) < 22) { err(`tabs-daemon needs Node 22 or newer (this is ${process.version}).`); return 2 }
  const f = parseFlags(argv)
  if ('error' in f) { err(`${f.error}\n\n${USAGE}`); return 2 }
  const cmd = f.pos[0] ?? 'help'
  switch (cmd) {
    case 'join': return cmdJoin(f)
    case 'list': case 'ls': return cmdList(f)
    case 'remove': case 'rm': case 'leave': return cmdRemove(f)
    case 'status': return cmdStatus(f)
    case 'start': return cmdStart(f)
    case 'stop': { const r = await stopDaemon(f.dataRoot); (r.ok ? out : err)(r.message); if (r.ok && serviceInstalled(serviceSpec(f.dataRoot))) out('The login service starts it again at the next login; `tabs-daemon service uninstall` removes it.'); return r.ok ? 0 : 1 }
    case 'restart': return cmdRestart(f)
    case 'service': return cmdService(f)
    case 'update': return cmdUpdate(f)
    case 'install-cli': { const r = installCli(); (r.ok ? out : err)(r.message); return r.ok ? 0 : 1 }
    case 'help': out(USAGE); return 0
    default:
      // `tabs-daemon <url> <code>`: join is the common case
      if ((f.pos.length === 2 && normalizePairUrl(f.pos[0]!)) || f.pos[0]?.startsWith('boathouse://')) return cmdJoin({ ...f, pos: ['join', ...f.pos] })
      err(`Unknown command "${cmd}".\n\n${USAGE}`)
      return 2
  }
}

const isMain = (): boolean => { try { return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href } catch { return false } } // realpath: a server runs it through a link, /opt/tabs/current
if (isMain()) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { err(`tabs-daemon: ${(e as Error).message}`); process.exit(1) })
}
