import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dataRootId, resolveDataRoot } from '@tabs/protocol/dataroot'

// The headless daemon as a per-user background service, so it starts at login/boot and comes back after a crash:
// a LaunchAgent on macOS, a systemd user unit on Linux. Generating the files is pure (tested); installing shells out to launchctl/systemctl.

/** How to run the daemon from this checkout: this Node, tsx's loader, main.ts. One process (no tsx CLI wrapper), so its pid is the daemon's. */
export interface DaemonCommand { node: string; args: string[]; cwd: string }
export function daemonCommand(node = process.execPath): DaemonCommand {
  if (import.meta.url.endsWith('.mjs')) return { node, args: [fileURLToPath(new URL('./main.mjs', import.meta.url))], cwd: homedir() } // the bundled runtime an SSH host runs (plugins/sshenv): no tsx there
  const main = fileURLToPath(new URL('./main.ts', import.meta.url))
  return { node, args: ['--import', import.meta.resolve('tsx'), main], cwd: homedir() }
}

export interface ServiceSpec { label: string; cmd: DaemonCommand; dataRoot: string; logFile: string; explicitRoot: boolean; /** Where this data root's server is, when the owner set it. */ env?: Record<string, string> }

/** A service gets none of the shell's variables, so this goes in its file. Never PORT: a shell in some project has that project's, and it would stay for good. The server writes its port down itself (dataroot.ts serverAt). */
const SERVER_ENV = ['TABS_SERVER_URL'] as const

/** One service per data root: the default root is `com.boathouse.daemon`, another root (a test, a second profile) gets its own label. */
export function serviceSpec(dataRoot: string, env: NodeJS.ProcessEnv = process.env, cmd = daemonCommand()): ServiceSpec {
  const isDefault = resolve(dataRoot) === resolve(resolveDataRoot({ ...env, TABS_DATA_ROOT: '', BOATHOUSE_DATA_ROOT: '', GROKBOT_DATA_ROOT: '' }))
  return { label: isDefault ? 'com.boathouse.daemon' : `com.boathouse.daemon.${dataRootId(dataRoot)}`, cmd, dataRoot, logFile: join(dataRoot, 'logs', 'daemon-service.log'), explicitRoot: !isDefault, env: Object.fromEntries(SERVER_ENV.flatMap((k) => (env[k] ? [[k, env[k]]] : []))) }
}

/** In every file this writes: a service file without it was made by hand (sliger's boathouse-daemon.service) and is never overwritten. */
export const MARKER = 'Written by boathouse-daemon service install'

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Both data-root names: the file outlives the build that wrote it, and a build from before the rename reads only the old one.
const serviceEnv = (s: ServiceSpec): Record<string, string> => ({ ...(s.explicitRoot ? { TABS_DATA_ROOT: s.dataRoot, BOATHOUSE_DATA_ROOT: s.dataRoot } : {}), ...s.env })
/** What an earlier install wrote: `start`, `restart` and `update` write the file again, often from a shell without it. */
function savedEnv(file: string): Record<string, string> {
  let t = ''
  try { t = readFileSync(file, 'utf8') } catch { return {} }
  return Object.fromEntries(SERVER_ENV.flatMap((k) => { const v = new RegExp(`(?:<key>${k}</key><string>|^Environment="?${k}=)([\\w.:/[\\]-]+)`, 'm').exec(t)?.[1]; return v ? [[k, v]] : [] }))
}

/** KeepAlive only on a crash: a clean exit (superseded by another daemon, `tabs-daemon stop`) stays down instead of fighting the other one. */
export function launchdPlist(s: ServiceSpec): string {
  const env = serviceEnv(s)
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<!-- ${MARKER} -->
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(s.label)}</string>
  <key>ProgramArguments</key>
  <array>
${[s.cmd.node, ...s.cmd.args].map((a) => `    <string>${xml(a)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${xml(s.cmd.cwd)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${Object.entries(env).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join('\n')}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${xml(s.logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(s.logFile)}</string>
</dict>
</plist>
`
}

const q = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, '\\$1')}"`)
/** KillMode: a restart or an update ends the daemon alone. Coding sessions run under supervisors of their own for the next one; systemd would end them too, and wait 90 s for it. */
export function systemdUnit(s: ServiceSpec): string {
  return `# ${MARKER}
[Unit]
Description=Tabs daemon (runs tools for your Tabs servers)
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${[s.cmd.node, ...s.cmd.args].map(q).join(' ')}
WorkingDirectory=${q(s.cmd.cwd)}
${Object.entries(serviceEnv(s)).map(([k, v]) => `Environment=${q(`${k}=${v}`)}\n`).join('')}Restart=on-failure
RestartSec=5
KillMode=process
StandardOutput=append:${s.logFile}
StandardError=append:${s.logFile}

[Install]
WantedBy=default.target
`
}

export const unitName = (s: ServiceSpec) => `${s.label.replace(/^com\.boathouse\./, 'boathouse-').replace(/\./g, '-')}.service`
export function serviceFile(s: ServiceSpec, platform = process.platform, home = homedir()): string | undefined {
  if (platform === 'darwin') return join(home, 'Library', 'LaunchAgents', `${s.label}.plist`)
  if (platform === 'linux') return join(home, '.config', 'systemd', 'user', unitName(s))
  return undefined
}

export type Run = (cmd: string, args: string[]) => string
const run: Run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20_000 })
const tryRun = (r: Run, cmd: string, args: string[]): boolean => { try { r(cmd, args); return true } catch { return false } }

export interface ServiceResult { ok: boolean; file?: string; message: string }

/** Writes the service file and (re)starts it. A daemon started by hand exits by itself once the service's daemon claims the data root. */
export function installService(s: ServiceSpec, r: Run = run, platform = process.platform, home = homedir()): ServiceResult {
  const file = serviceFile(s, platform, home)
  if (!file) return { ok: false, message: `No background service on ${platform}. Start the daemon by hand: tabs-daemon start` }
  if (handMade(file)) return { ok: false, file, message: `${file} already exists and was not written by tabs-daemon, so it is left alone. If it runs the daemon, joined servers are picked up without it; restart that service to apply a change.` }
  s = { ...s, env: { ...savedEnv(file), ...s.env } }
  mkdirSync(join(s.dataRoot, 'logs'), { recursive: true, mode: 0o700 })
  mkdirSync(join(file, '..'), { recursive: true })
  if (platform === 'darwin') {
    writeFileSync(file, launchdPlist(s))
    const domain = `gui/${userInfo().uid}`
    tryRun(r, 'launchctl', ['bootout', `${domain}/${s.label}`]) // an older copy of the job: replaced
    try { r('launchctl', ['bootstrap', domain, file]) } catch (e) { return { ok: false, file, message: `launchctl bootstrap failed: ${(e as { stderr?: string }).stderr?.trim() || (e as Error).message}` } }
    return { ok: true, file, message: `Installed ${file}. It starts at login and restarts after a crash. Log: ${s.logFile}` }
  }
  writeFileSync(file, systemdUnit(s))
  try {
    r('systemctl', ['--user', 'daemon-reload'])
    r('systemctl', ['--user', 'enable', unitName(s)])
    r('systemctl', ['--user', 'restart', unitName(s)])
  } catch (e) { return { ok: false, file, message: `systemctl failed: ${(e as { stderr?: string }).stderr?.trim() || (e as Error).message}` } }
  let linger = false // without lingering, a user unit stops at logout and waits for a login after a reboot
  try { linger = /Linger=yes/.test(r('loginctl', ['show-user', userInfo().username, '--property=Linger'])) } catch { /* unknown: show the hint */ }
  return { ok: true, file, message: `Installed ${file}. Log: ${s.logFile}${linger ? '' : `\nTo keep it running with nobody logged in (after a reboot), run once: sudo loginctl enable-linger ${userInfo().username}`}` }
}

export function uninstallService(s: ServiceSpec, r: Run = run, platform = process.platform, home = homedir()): ServiceResult {
  const file = serviceFile(s, platform, home)
  if (!file || !existsSync(file)) return { ok: true, message: 'No background service is installed.' }
  if (handMade(file)) return { ok: false, file, message: `${file} was not written by tabs-daemon; remove it yourself if you mean to.` }
  if (platform === 'darwin') tryRun(r, 'launchctl', ['bootout', `gui/${userInfo().uid}/${s.label}`])
  else { tryRun(r, 'systemctl', ['--user', 'disable', '--now', unitName(s)]); tryRun(r, 'systemctl', ['--user', 'daemon-reload']) }
  rmSync(file, { force: true })
  return { ok: true, file, message: `Removed ${file}; the service's daemon stopped.` }
}

const handMade = (file: string): boolean => { try { return !readFileSync(file, 'utf8').includes(MARKER) } catch { return false } }

export const serviceInstalled = (s: ServiceSpec, platform = process.platform, home = homedir()): boolean => { const f = serviceFile(s, platform, home); return !!f && existsSync(f) }
