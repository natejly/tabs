// tabs serve | up | status | pair | app: run a server without the desktop app, make it reachable, and open folders in the running app.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, realpathSync } from 'node:fs'
import { homedir, hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { dataRootId, resolveDataRoot } from '@tabs/protocol/dataroot'
import { encodeJoin } from '@tabs/protocol/joinlink'
import { isTailnetIpv4, type BindStatus, type CodeStartRes, type PairStartResponse } from '@tabs/protocol'
import { runningDaemon } from '../control.js'
import { serviceInstalled, serviceSpec } from '../service.js'
import { api, CliError, connect, defaultUrl, flags, ms, out, printJson, sleep, type Conn, type Global } from './client.js'

export const SERVE_USAGE = `tabs serve [--port <n>] [--data-root <dir>] [--tailscale] [--pair]
  Runs the Tabs server here, in this terminal, without the desktop app. Stop it with Ctrl-C.
  --tailscale  also listen on this computer's Tailscale address, so your other computers and phone can connect
  --pair       print a one-time code to pair another computer
tabs up [--no-tailscale] [--no-pair]    start a background server if none runs, open it to your tailnet, print a pairing code
tabs status                             is the server up, who can reach it, what it is doing
tabs pair [--owner] [--label <name>]    a one-time code for another computer (it must be on your tailnet)
tabs pair approve|deny <number>         answer a code's request without the app (needs TABS_TOKEN, the owner token)
tabs pair auto [on|off]                 whether your other computers on this Tailscale account pair with this server by themselves, and which did (on|off needs TABS_TOKEN)
tabs app [dir]                          open a folder in the Tabs app (the same as \`tabs .\`)`

/** How to start the server from here: the packaged bundle next to this one, else the checkout's source. */
export function serverLaunch(here: string): { cmd: string; args: string[]; cwd?: string; env: Record<string, string> } | undefined {
  const dir = dirname(here)
  const bundle = resolve(dir, '..', 'server', 'server.mjs')
  if (existsSync(bundle)) return { cmd: process.execPath, args: [bundle], env: { TABS_RESOURCES: resolve(dir, '..') } }
  for (const up of ['../../../server', '../../server']) { // packages/daemon/src/tabs -> packages/server (source), or a bundle in packages/daemon/dist
    const pkg = resolve(dir, up)
    if (existsSync(join(pkg, 'src', 'main.ts'))) return { cmd: process.execPath, args: ['--import', 'tsx', 'src/main.ts'], cwd: pkg, env: {} }
  }
  return undefined
}

async function healthy(url: string, fetcher: typeof fetch = fetch): Promise<{ dataRootId?: string } | null> {
  try { const r = await fetcher(`${url}/health`, { signal: AbortSignal.timeout(2500) }); return r.ok ? ((await r.json()) as { dataRootId?: string }) : null } catch { return null }
}
async function waitUp(url: string, s: number, child?: ChildProcess): Promise<boolean> {
  for (const end = Date.now() + s * 1000; Date.now() < end; await sleep(400)) { if (child && child.exitCode !== null) return false; if (await healthy(url)) return true }
  return false
}

export function tailscaleIp(exec: (c: string, a: string[]) => string = (c, a) => execFileSync(c, a, { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] })): string {
  let o: string
  try { o = exec('tailscale', ['ip', '-4']) } catch (e) {
    throw new CliError((e as NodeJS.ErrnoException).code === 'ENOENT' ? 'Tailscale is not installed here. Install it from https://tailscale.com/download and sign in, then run this again.' : 'Tailscale is installed but not connected. Run `tailscale up`, then try again.')
  }
  const ip = o.split('\n').map((l) => l.trim()).find(Boolean)
  if (!ip || !isTailnetIpv4(ip)) throw new CliError('Tailscale gave no 100.x address. Check `tailscale ip -4`.')
  return ip
}

/** The server listens on this computer's tailnet address too (saved server-side; survives restarts). `tell` prints what that means; only then is the server told that the owner knows, and lets their computers in. */
export async function openToTailnet(c: Conn, tell: (b: BindStatus) => void, ip = tailscaleIp()): Promise<void> {
  let b = await api<BindStatus>(c, 'GET', '/api/bind')
  if (b.tailnetIp === ip && !b.restartRequired) return tell(b)
  try {
    b = await api<BindStatus>(c, 'PUT', '/api/bind', { host: ip })
    if (b.autoPair !== 'wait') return tell(b)
    tell({ ...b, autoPair: 'on' })
    await api(c, 'PUT', '/api/bind', { host: ip, told: true })
  } catch (e) { throw e instanceof CliError && /^403/.test(e.message) ? new CliError(`Opening the server to your tailnet (${ip}) is done in the Tabs app, because it changes who can reach this computer. Do that there, then run this again.`) : e }
}

/** Whether the owner's other computers come in by themselves, and how to change that: a server without the app has no switch to look at. */
export const autoLine = (auto: BindStatus['autoPair']): string => {
  const set = (v: string) => `TABS_TOKEN=<token in server.json> tabs pair auto ${v}`
  return auto === 'on' ? `Your other computers on this Tailscale account pair with this server by themselves, and can then run commands here. To stop that: ${set('off')}`
    : auto === 'wait' ? `Your other computers on this Tailscale account can pair with this server by themselves, and then run commands here. That is not on yet: ${set('on|off')}`
    : 'Computers pair with this server only with a code.'
}

/** Who already did: with no app on this computer, nothing else says so. */
export const cameLines = (came: BindStatus['cameIn']): string[] => (came?.length ? [`Came in without a code: ${came.map((x) => x.name + (x.gone ? ' (its access has ended)' : '')).join(', ')}`] : [])

export async function mintCode(c: Conn, o: { owner?: boolean; label?: string } = {}): Promise<{ address: string; code: string; minutes: number; link: string; grant: string; pendingApproval?: boolean; tag?: string }> {
  const bind = await api<BindStatus>(c, 'GET', '/api/bind')
  if (!bind.tailnetIp) throw new CliError('This server listens only on this computer. Run `tabs up` (or `tabs serve --tailscale`) first, so the other computer has an address to reach.')
  if (bind.restartRequired) throw new CliError(`The tailnet address ${bind.tailnetIp} is saved but the server is not listening on it yet. Restart the server, then try again.`)
  const port = new URL(c.url).port || '80'
  const address = `http://${bind.tailnetIp}${port === '80' ? '' : `:${port}`}`
  const r = await api<PairStartResponse>(c, 'POST', '/api/devices/pair/start', { url: address, grant: o.owner ? 'owner' : 'device', secrets: false, ...(o.label ? { label: o.label } : {}) })
  return { address, code: r.code, minutes: Math.max(1, Math.round((r.expiresAt - Date.now()) / 60_000)), link: encodeJoin([{ name: hostname(), url: address, code: r.code }]), grant: r.grant, ...(r.pendingApproval ? { pendingApproval: true, ...(r.tag ? { tag: r.tag } : {}) } : {}) }
}
const printCode = (p: Awaited<ReturnType<typeof mintCode>>): void => {
  out(`\n  Address:  ${p.address}\n  Code:     ${p.code}   (works once, expires in ${p.minutes} minutes${p.grant === 'owner' ? '; full control' : ''})\n\nOn the other computer: open ${p.link}\n  or, in a terminal there: tabs-daemon join ${p.address} ${p.code}${p.pendingApproval ? `\n\nThis code does not work yet. Request ${p.tag ?? ''}: the Tabs app on this computer is asking you to approve it. Choose Approve only if the dialog shows the same number as this line (a Bot can run this command too).\nNo app on this computer (a server run with \`tabs serve\`)? Approve it from a terminal with the owner token: TABS_TOKEN=<token in server.json> tabs pair approve ${p.tag ?? '<number>'}   (or \`deny\`).` : ''}`)
}

export async function serve(argv: readonly string[], g: Global, here: string): Promise<number> {
  const f = flags(argv, { options: { port: { type: 'string' }, tailscale: { type: 'boolean' }, pair: { type: 'boolean' } } })
  const port = Number(f.values.port ?? new URL(g.url ?? defaultUrl()).port ?? 4000) || 4000
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new CliError('--port is 1 to 65535.')
  const dataRoot = g.dataRoot ?? resolveDataRoot()
  const url = `http://127.0.0.1:${port}`
  const there = await healthy(url)
  if (there) throw new CliError(there.dataRootId === dataRootId(dataRoot) ? `Tabs is already running here (${url}). Use \`tabs pair\` to connect another computer, or --data-root and --port for a second server.` : `Something else already answers on ${url}. Pick another --port.`)
  const launch = serverLaunch(here)
  if (!launch) throw new CliError('This copy of the `tabs` command has no server next to it. Run it from a Tabs install or a checkout (pnpm install).')
  mkdirSync(dataRoot, { recursive: true, mode: 0o700 })
  const child = spawn(launch.cmd, launch.args, { cwd: launch.cwd, stdio: 'inherit', env: { ...process.env, ...launch.env, PORT: String(port), TABS_DATA_ROOT: dataRoot } })
  const stop = (sig: NodeJS.Signals) => () => child.kill(sig)
  process.on('SIGINT', stop('SIGINT')); process.on('SIGTERM', stop('SIGTERM'))
  const exited = new Promise<number>((r) => child.on('exit', (code) => r(code ?? 0)))
  if (await waitUp(url, 90, child)) {
    out(`\nTabs server running at ${url}\nData: ${dataRoot}`)
    if (f.values.tailscale || f.values.pair) {
      try {
        const c = await connect({ url, dataRoot })
        if (f.values.tailscale) await openToTailnet(c, (b) => out(`Also listening on ${b.tailnetIp}${b.restartRequired ? ' after a restart' : ''}.\n${autoLine(b.autoPair)}`))
        if (f.values.pair) printCode(await mintCode(c))
      } catch (e) { out(`\n${(e as Error).message}`) }
    }
  }
  return exited
}

export async function up(argv: readonly string[], g: Global, here: string): Promise<number> {
  const f = flags(argv, { options: { 'no-tailscale': { type: 'boolean' }, 'no-pair': { type: 'boolean' } } })
  const dataRoot = g.dataRoot ?? resolveDataRoot()
  const url = (g.url ?? defaultUrl()).replace(/\/+$/, '')
  if (!(await healthy(url))) {
    const launch = serverLaunch(here)
    if (!launch) throw new CliError('No server is running and this copy has none to start. Open the Tabs app, or install it first.')
    const port = new URL(url).port || '4000'
    mkdirSync(join(dataRoot, 'logs'), { recursive: true, mode: 0o700 })
    const log = openSync(join(dataRoot, 'logs', 'tabs-serve.log'), 'a', 0o600)
    const child = spawn(launch.cmd, launch.args, { cwd: launch.cwd, detached: true, stdio: ['ignore', log, log], env: { ...process.env, ...launch.env, PORT: port, TABS_DATA_ROOT: dataRoot } })
    child.unref(); closeSync(log)
    if (!(await waitUp(url, 90, child))) throw new CliError(`The server did not come up. Look at ${join(dataRoot, 'logs', 'tabs-serve.log')}`)
    out(`Started a background server (pid ${child.pid}). It stops when you log out or reboot; the Tabs app keeps its own running.`)
  } else out(`A server is already running at ${url}.`)
  const c = await connect({ ...g, url })
  if (!f.values['no-tailscale']) {
    try { await openToTailnet(c, (b) => out(`Listening on your tailnet at ${b.tailnetIp}.\n${autoLine(b.autoPair)}`)) } catch (e) { out(`Not opened to your tailnet: ${(e as Error).message}`) }
  }
  if (!f.values['no-pair']) { try { printCode(await mintCode(c)) } catch (e) { out(`\nNo pairing code: ${(e as Error).message}`) } }
  return 0
}

export async function status(g: Global): Promise<number> {
  const dataRoot = g.dataRoot ?? resolveDataRoot()
  const url = (g.url ?? defaultUrl()).replace(/\/+$/, '')
  const d = runningDaemon(dataRoot)
  const service = ((): boolean => { try { return serviceInstalled(serviceSpec(dataRoot)) } catch { return false } })() // the spec resolves tsx, which a bundled copy does not carry
  const info: Record<string, unknown> = { url, dataRoot, server: 'not running', daemon: d ? { pid: d.pid, standalone: d.standalone } : null, daemonService: service }
  let ok = false
  if (await healthy(url)) {
    try {
      const c = await connect({ ...g, url })
      const [i, b, s] = await Promise.all([api<{ pid: number; uptimeMs: number; node: string }>(c, 'GET', '/api/tabscli/info').catch(() => null), api<BindStatus>(c, 'GET', '/api/bind').catch(() => null), api<{ active: number; waiting: number; queued: number }>(c, 'GET', '/api/claude-code/summary').catch(() => null)])
      Object.assign(info, { server: 'running', ...(i ? { pid: i.pid, uptimeMs: i.uptimeMs } : {}), ...(b ? { reach: { local: url, tailnet: b.tailnetIp ? `http://${b.tailnetIp}:${new URL(url).port || 80}` : null, restartRequired: !!b.restartRequired, ...(b.autoPair ? { autoPair: b.autoPair } : {}), ...(b.cameIn ? { cameIn: b.cameIn } : {}) } } : {}), ...(s ? { sessions: s } : {}) })
      ok = true
    } catch (e) { info.server = (e as Error).message }
  }
  if (g.json) { printJson(info); return ok ? 0 : 1 }
  out(`Server:  ${info.server === 'running' ? `running at ${url}${info.pid ? `, pid ${info.pid}, up ${ms(info.uptimeMs as number)}` : ''}` : String(info.server)}`)
  out(`Data:    ${dataRoot}`)
  const reach = info.reach as { tailnet: string | null; autoPair?: BindStatus['autoPair']; cameIn?: BindStatus['cameIn'] } | undefined
  if (reach) out(`Reach:   this computer${reach.tailnet ? `, and your tailnet at ${reach.tailnet}` : ' only (run `tabs up` to open it to your tailnet)'}`)
  if (reach?.tailnet) out(`Pairing: ${autoLine(reach.autoPair)}`)
  for (const l of cameLines(reach?.cameIn)) out(`         ${l}`)
  const s = info.sessions as { active: number; waiting: number; queued: number } | undefined
  if (s) out(`Work:    ${s.active} running, ${s.waiting} waiting for you, ${s.queued} queued`)
  out(`Daemon:  ${d ? `running, pid ${d.pid}` : 'not running'}${info.daemonService ? '; login service installed' : ''}`)
  if (!ok) out('\nOpen the Tabs app, or run `tabs serve`.')
  return ok ? 0 : 1
}

export async function pair(argv: readonly string[], g: Global, c: () => Promise<Conn>): Promise<number> {
  const f = flags(argv, { options: { owner: { type: 'boolean' }, label: { type: 'string' } } })
  const verb = f.positionals[0]
  if (verb === 'approve' || verb === 'deny') { // the headless way to answer a request: the owner token only (the command's own token is refused)
    if (!process.env.TABS_TOKEN) throw new CliError(`\`tabs pair ${verb}\` needs the owner token: run it as TABS_TOKEN=<token from server.json> tabs pair ${verb} <number>. The command's own token cannot approve.`, 3)
    const oc = await connect(g)
    const w = (await api<{ requestId: string; tag: string }[]>(oc, 'GET', '/api/devices/pair/requests'))[0]
    if (!w) throw new CliError('No pairing request is waiting.')
    if (f.positionals[1] !== w.tag) throw new CliError(`The request waiting is ${w.tag}, not ${f.positionals[1] ?? '(no number given)'}. Check the number printed by \`tabs pair\`.`)
    await api(oc, 'POST', `/api/devices/pair/requests/${w.requestId}`, { approve: verb === 'approve' })
    out(verb === 'approve' ? `Approved request ${w.tag}. The code works now.` : `Denied request ${w.tag}.`)
    return 0
  }
  if (verb === 'auto') {
    const want = f.positionals[1]
    if (want !== undefined && want !== 'on' && want !== 'off') throw new CliError('Use `tabs pair auto`, `tabs pair auto on` or `tabs pair auto off`.')
    if (want && !process.env.TABS_TOKEN) throw new CliError(`\`tabs pair auto ${want}\` needs the owner token: run it as TABS_TOKEN=<token from server.json> tabs pair auto ${want}. The command's own token cannot change who gets in.`, 3)
    const oc = await c()
    if (want) await api(oc, 'PUT', '/api/devices/pair/tailnet', { on: want === 'on' })
    const { autoPair, cameIn } = await api<BindStatus>(oc, 'GET', '/api/bind')
    if (g.json) printJson({ autoPair, ...(cameIn ? { cameIn } : {}) }); else out([autoLine(autoPair), ...cameLines(cameIn)].join('\n'))
    return 0
  }
  if (f.positionals.length) throw new CliError(`Unknown: ${f.positionals[0]}. Use \`tabs pair [--owner] [--label <name>]\`, \`tabs pair approve|deny <number>\`, or \`tabs pair auto [on|off]\`.`)
  const p = await mintCode(await c(), { owner: f.values.owner, label: f.values.label })
  if (g.json) printJson(p); else printCode(p)
  return 0
}

/** boathouse://code/<bot>/<session>: the app opens that coding session. */
export const sessionLink = (r: Pick<CodeStartRes, 'agentId' | 'id'>): string => `boathouse://code/${encodeURIComponent(r.agentId)}/${encodeURIComponent(r.id)}`

/** How a terminal reaches the desktop app, to start it or hand it a link: macOS `open`; Linux the installed app itself (a second launch passes its arguments to the running one). undefined: no app, or no screen here. */
export function appCommand(link: string | undefined, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home: string = homedir(), exists: (p: string) => boolean = existsSync): { cmd: string; args: string[] } | undefined {
  if (platform === 'darwin') return { cmd: 'open', args: link ? [link] : ['-a', env.TABS_APP || 'Tabs'] }
  if (platform !== 'linux' || !(env.DISPLAY || env.WAYLAND_DISPLAY)) return undefined
  const exe = env.TABS_APP || join(home, '.local/opt/Tabs/tabs') // where `pnpm install-local` puts it
  if (exists(exe)) return { cmd: exe, args: link ? [link] : [] }
  return link ? { cmd: 'xdg-open', args: [link] } : undefined
}
const launch = (c: { cmd: string; args: string[] }): void => {
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE // the launcher may run this command on the app's own binary; the app must not start as node
  spawn(c.cmd, c.args, { stdio: 'ignore', detached: true, env }).on('error', () => {}).unref()
}

/** `tabs .`: approve the folder, start an idle session in it and bring the app to it. Starts the app first when it is not running. */
export async function openFolder(dir: string, g: Global): Promise<number> {
  let path: string
  try { path = realpathSync(resolve(dir)) } catch { throw new CliError(`${dir} is not a folder.`) }
  const url = (g.url ?? defaultUrl()).replace(/\/+$/, '')
  if (!(await healthy(url))) {
    const start = appCommand(undefined)
    if (!start) throw new CliError('Tabs is not running. Open it, or run `tabs serve`.')
    launch(start)
    out('Opening Tabs…')
    if (!(await waitUp(url, 60))) throw new CliError('Tabs did not start in time. Open it by hand and run this again.', 3)
  }
  const c = await connect({ ...g, url })
  const { engine } = await api<{ engine: string }>(c, 'GET', '/api/claude-code/default-engine')
  const r = await api<CodeStartRes>(c, 'POST', '/api/claude-code/sessions', { path, engine, prompt: '' }, { ms: 120_000 })
  const show = appCommand(sessionLink(r))
  if (show) launch(show)
  out(`${r.title || path}  (${r.id})${show && show.cmd !== 'xdg-open' ? '' : '\nOpen Tabs to see it.'}`)
  return 0
}
