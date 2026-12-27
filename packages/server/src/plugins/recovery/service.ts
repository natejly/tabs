import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dataRootId } from '@tabs/protocol/dataroot'
import { HttpError } from '../../util.js'
import * as linux from './service.linux.js'

// P28: the server as a launchd user agent, so quitting the app keeps runs going and a login or reboot brings the server (and auto-resume) back.
// Linux is the same switch over a systemd user unit (service.linux.ts).
// Off by default. On macOS only a server started by node can be installed: the packaged app runs it as an Electron utilityProcess, which has no free-standing binary yet (unverified path).

export interface ServiceSpec { label: string; node: string; args: string[]; cwd: string; dataRoot: string; port: number; logFile: string }
export interface ServiceStatus { supported: boolean; why?: string; installed: boolean; running: boolean; label?: string; file?: string; /** Linux: what still stands between the owner and a service that survives a reboot. */ note?: string }

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const MARKER = 'Written by the Tabs server service install'

/** KeepAlive only after a crash: a clean exit (quit from the service menu) stays down. */
export function plist(s: ServiceSpec): string {
  const env = { TABS_DATA_ROOT: s.dataRoot, BOATHOUSE_DATA_ROOT: s.dataRoot /* a build from before the rename reads only this */, PORT: String(s.port), TABS_STDERR_LOGFILE: '1', PATH: process.env.PATH ?? '/usr/bin:/bin' }
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- ${MARKER} -->
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(s.label)}</string>
  <key>ProgramArguments</key>
  <array>
${[s.node, ...s.args].map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${xml(s.cwd)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Interactive</string>
  <key>StandardOutPath</key><string>${xml(s.logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(s.logFile)}</string>
</dict>
</plist>
`
}

export interface Deps { platform: NodeJS.Platform; home: string; uid: number; user: string; electron: boolean; run: (cmd: string, args: string[]) => string }
export const deps: Deps = {
  platform: process.platform, home: os.homedir(), uid: os.userInfo().uid, user: os.userInfo().username, electron: !!process.versions.electron,
  run: (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 }),
}

/** One service per data folder. */
export const labelOf = (dataRoot: string): string => `com.boathouse.server.${dataRootId(dataRoot)}`
const fileOf = (label: string) => path.join(deps.home, 'Library', 'LaunchAgents', `${label}.plist`)

export function specOf(dataRoot: string, port: number): ServiceSpec {
  return { label: labelOf(dataRoot), node: process.execPath, args: [...process.execArgv, process.argv[1] ?? ''], cwd: process.cwd(), dataRoot, port, logFile: path.join(dataRoot, 'logs', 'server.log') }
}

export function status(dataRoot: string, port = 4000): ServiceStatus {
  if (deps.platform === 'linux') return linux.status(dataRoot, port)
  const label = labelOf(dataRoot), file = fileOf(label)
  const base = { label, file, installed: fs.existsSync(file), running: false }
  if (deps.platform !== 'darwin') return { ...base, supported: false, why: 'The background service needs macOS or Linux.', installed: false }
  if (deps.electron) return { ...base, supported: false, why: 'This copy of Tabs runs its server inside the app. A standalone server is not packaged yet.' }
  let running = false
  if (base.installed) { try { running = /\bpid = \d+/.test(deps.run('launchctl', ['print', `gui/${deps.uid}/${label}`])) } catch { /* not loaded */ } }
  return { ...base, supported: true, running }
}

export function install(dataRoot: string, port: number): ServiceStatus {
  // A test server (fake model) must not leave a service in the real account: it would outlive the test and restart for ever.
  if (process.env.TABS_FAKE_PROVIDER === '1' && deps.home === os.homedir()) throw new HttpError(409, 'A test server does not install a background service.')
  if (deps.platform === 'linux') return linux.install(dataRoot, port)
  const st = status(dataRoot)
  if (!st.supported) throw new HttpError(409, st.why ?? 'Not supported here')
  if (st.installed && !fs.readFileSync(st.file!, 'utf8').includes(MARKER)) throw new HttpError(409, `${st.file} was not written by Tabs, so it is left alone.`)
  fs.mkdirSync(path.join(dataRoot, 'logs'), { recursive: true, mode: 0o700 })
  fs.mkdirSync(path.dirname(st.file!), { recursive: true })
  fs.writeFileSync(st.file!, plist(specOf(dataRoot, port)))
  const domain = `gui/${deps.uid}`
  try { deps.run('launchctl', ['bootout', `${domain}/${st.label}`]) } catch { /* not loaded yet */ }
  // This server still holds the data folder: the service copy exits and launchd retries every 10 s, so it takes over once this one stops.
  try { deps.run('launchctl', ['bootstrap', domain, st.file!]) } catch (e) { throw new HttpError(500, `launchctl bootstrap failed: ${(e as { stderr?: string }).stderr?.trim() || (e as Error).message}`) }
  return status(dataRoot)
}

export function uninstall(dataRoot: string, port = 4000): ServiceStatus {
  if (deps.platform === 'linux') return linux.uninstall(dataRoot, port)
  const st = status(dataRoot)
  if (st.installed && fs.readFileSync(st.file!, 'utf8').includes(MARKER)) {
    try { deps.run('launchctl', ['bootout', `gui/${deps.uid}/${st.label}`]) } catch { /* not loaded */ }
    fs.rmSync(st.file!, { force: true })
  }
  return status(dataRoot)
}

/** Restart the service's server (kickstart -k): runs stop and recover from the journal, as after any server restart. */
export function restart(dataRoot: string, port = 4000): ServiceStatus {
  if (deps.platform === 'linux') return linux.restart(dataRoot, port)
  const st = status(dataRoot)
  if (!st.installed) throw new HttpError(409, 'The background service is not installed.')
  try { deps.run('launchctl', ['kickstart', '-k', `gui/${deps.uid}/${st.label}`]) } catch (e) { throw new HttpError(500, `launchctl kickstart failed: ${(e as { stderr?: string }).stderr?.trim() || (e as Error).message}`) }
  return status(dataRoot)
}

