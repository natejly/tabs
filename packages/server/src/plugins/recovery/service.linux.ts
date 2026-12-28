// The server as a systemd user service (Linux): same switch as the macOS LaunchAgent, off by default.
import fs from 'node:fs'
import path from 'node:path'
import { dataRootId } from '@tabs/protocol/dataroot'
import { HttpError } from '../../util.js'
import { deps, MARKER, specOf, type ServiceSpec, type ServiceStatus } from './service.js'

export const unitName = (dataRoot: string): string => `tabs-server-${dataRootId(dataRoot)}.service`
const fileOf = (dataRoot: string) => path.join(deps.home, '.config', 'systemd', 'user', unitName(dataRoot))
const ctl = (...args: string[]) => deps.run('systemctl', ['--user', ...args])
const tryCtl = (...args: string[]): string => { try { return ctl(...args).trim() } catch (e) { return String((e as { stdout?: unknown }).stdout ?? '').trim() } } // is-active and is-enabled exit non-zero for "no"
const stderr = (e: unknown) => (e as { stderr?: string }).stderr?.trim() || (e as Error).message

/** A Node 22.13+ on PATH: the packaged app cannot run its own server outside itself (the RunAsNode fuse is off). */
export function systemNode(pathVar = process.env.PATH ?? ''): string | undefined {
  for (const dir of [...pathVar.split(':'), '/usr/local/bin', '/usr/bin']) {
    if (!path.isAbsolute(dir)) continue
    const bin = path.join(dir, 'node')
    try {
      const [major, minor] = deps.run(bin, ['-v']).trim().replace(/^v/, '').split('.').map(Number)
      if (major! > 22 || (major === 22 && minor! >= 13)) return bin
    } catch { /* not there */ }
  }
  return undefined
}

/** What the unit runs: this same server under node, or the packaged bundle under the system's node. */
export function linuxSpec(dataRoot: string, port: number): ServiceSpec | { why: string } {
  if (!deps.electron) return specOf(dataRoot, port)
  const resources = process.env.TABS_RESOURCES
  const script = resources && path.join(resources, 'server', 'server.mjs')
  if (!script || !fs.existsSync(script)) return { why: 'This copy of Tabs runs its server inside the app, and has no server it can run on its own.' }
  const node = systemNode()
  if (!node) return { why: 'The background service needs Node 22.13 or newer installed on this computer (the app cannot run its server on its own). Install it, then open this page again.' }
  return { ...specOf(dataRoot, port), node, args: [script], cwd: dataRoot }
}

/** systemd reads % as a specifier everywhere and, in Exec lines, $ as a variable. */
const spec = (s: string) => s.replace(/%/g, '%%')
const quoted = (s: string) => `"${spec(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const arg = (s: string) => quoted(s).replace(/\$/g, '$$$$')
/** Waits until nothing holds the port (the app's own server does while the app is open): without this the service would start and give up again (datalock.ts) for as long as the app is open. */
export const waitForPort = (port: number): string => `const n=require('net');const t=()=>{const s=n.createServer().once('error',()=>setTimeout(t,2000)).listen(${port},'127.0.0.1',()=>s.close())};t()`

export function unit(s: ServiceSpec): string {
  const env: Record<string, string> = { TABS_DATA_ROOT: s.dataRoot, BOATHOUSE_DATA_ROOT: s.dataRoot /* a build from before the rename reads only this */, PORT: String(s.port), TABS_STDERR_LOGFILE: '1', PATH: process.env.PATH ?? '/usr/bin:/bin' }
  for (const k of ['TABS_RESOURCES', 'TABS_CANVAS_KIT', 'PYTHONDONTWRITEBYTECODE']) if (process.env[k]) env[k] = process.env[k]!
  return `# ${MARKER}
[Unit]
Description=Tabs server (keeps work running while the app is closed)
StartLimitIntervalSec=0

[Service]
ExecStartPre=${[s.node, '-e', waitForPort(s.port)].map(arg).join(' ')}
ExecStart=${[s.node, ...s.args].map(arg).join(' ')}
WorkingDirectory=${spec(s.cwd)}
${Object.entries(env).map(([k, v]) => `Environment=${quoted(`${k}=${v}`)}`).join('\n')}
TimeoutStartSec=infinity
Restart=on-failure
RestartSec=10
StandardOutput=append:${spec(s.logFile)}
StandardError=append:${spec(s.logFile)}

[Install]
WantedBy=default.target
`
}

const lingering = (): boolean => { try { return /Linger=yes/.test(deps.run('loginctl', ['show-user', deps.user, '--property=Linger'])) } catch { return false } }

export function status(dataRoot: string, port: number): ServiceStatus {
  const file = fileOf(dataRoot), label = unitName(dataRoot)
  const base = { label, file, installed: fs.existsSync(file), running: false }
  try { ctl('show-environment') } catch { return { ...base, supported: false, why: 'This computer has no systemd user services, so the background service is not available.' } }
  const s = linuxSpec(dataRoot, port)
  if (!base.installed) return 'why' in s ? { ...base, supported: false, why: s.why } : { ...base, supported: true }
  const state = tryCtl('is-active', label)
  const notes: string[] = []
  if (tryCtl('is-enabled', label) !== 'enabled') notes.push('The service is turned off in systemd, so it will not start at login. Switch this off and on again.')
  if (state === 'activating') notes.push('Waiting for the port: it takes over when you quit the app.')
  else if (state !== 'active') notes.push(`The service is not running. See ${path.join(dataRoot, 'logs', 'server.log')}, then Restart service.`)
  if (!lingering()) notes.push(`To have it start at boot and stay up after you log out, run once in a terminal: sudo loginctl enable-linger ${deps.user}`)
  return { ...base, supported: true, running: state === 'active', ...(notes.length ? { note: notes.join(' ') } : {}) }
}

export function install(dataRoot: string, port: number): ServiceStatus {
  const st = status(dataRoot, port)
  const s = linuxSpec(dataRoot, port)
  if (!st.supported || 'why' in s) throw new HttpError(409, st.why ?? ('why' in s ? s.why : 'Not supported here'))
  if (st.installed && !fs.readFileSync(st.file!, 'utf8').includes(MARKER)) throw new HttpError(409, `${st.file} was not written by Tabs, so it is left alone.`)
  fs.mkdirSync(path.join(dataRoot, 'logs'), { recursive: true, mode: 0o700 })
  fs.mkdirSync(path.dirname(st.file!), { recursive: true })
  fs.writeFileSync(st.file!, unit(s))
  try { ctl('daemon-reload'); ctl('enable', st.label!); ctl('restart', '--no-block', st.label!) } catch (e) { throw new HttpError(500, `systemctl failed: ${stderr(e)}`) }
  return status(dataRoot, port)
}

export function uninstall(dataRoot: string, port: number): ServiceStatus {
  const st = status(dataRoot, port)
  if (!st.installed || !fs.readFileSync(st.file!, 'utf8').includes(MARKER)) return st
  const self = tryCtl('show', '--property=MainPID', '--value', st.label!) === String(process.pid)
  tryCtl('disable', st.label!)
  if (!self) tryCtl('stop', '--no-block', st.label!) // stopping ourselves would cut off the app that asked
  fs.rmSync(st.file!, { force: true })
  tryCtl('daemon-reload')
  return { ...status(dataRoot, port), ...(self ? { note: 'Turned off. The server running now came from the service and keeps going until you log out.' } : {}) }
}

export function restart(dataRoot: string, port: number): ServiceStatus {
  const st = status(dataRoot, port)
  if (!st.installed) throw new HttpError(409, 'The background service is not installed.')
  try { ctl('restart', '--no-block', st.label!) } catch (e) { throw new HttpError(500, `systemctl restart failed: ${stderr(e)}`) } // --no-block: this process may be the one restarting
  return status(dataRoot, port)
}
