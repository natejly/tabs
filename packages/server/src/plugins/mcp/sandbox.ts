import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * macOS seatbelt for local-command MCP servers. Unlike code mode (plugins/code/host.ts: deny default, one pinned Deno), an
 * arbitrary `npx`/`uvx`/binary server needs mach, sysctl, fork and DNS, so this profile allows those and walls off what matters:
 * files and the few mach services that reach other apps. Every path arrives as a -D param, never spliced into the text.
 *   - writes: only the server's scratch dir (HOME, TMPDIR and every package-manager cache live in it) and a few /dev nodes
 *     (the system temp dir is NOT writable: a per-server TMPDIR inside scratch replaces it);
 *   - reads: system paths, scratch, the command's install prefix and the owner's folder grants. Not the home folder, Desktop,
 *     Documents, ~/.ssh, keychains, browser profiles or the Boathouse data root (stat() of any path still works: names are not secret);
 *   - network: allowed, except loopback to Boathouse's own port and every unix socket but DNS (ssh-agent, docker, ...);
 *   - mach: no Apple events, pasteboard, window server, keychain daemon, LaunchServices or preferences daemon;
 *   - signals: only to itself and its own process group (never Tabs, other servers or the owner's programs); no LaunchServices opens; no preference writes.
 */
export const SANDBOX_EXEC = '/usr/bin/sandbox-exec'
const hostHasSandbox = (): boolean => process.platform === 'darwin' && fs.existsSync(SANDBOX_EXEC)
/** `available` is swapped by tests to exercise the no-sandbox refusal on a Mac. */
export const sandboxHost = { real: hostHasSandbox, available: hostHasSandbox }
export const sandboxAvailable = (): boolean => sandboxHost.available()

const SYSTEM_READ = ['/usr', '/bin', '/sbin', '/System', '/Library/Apple', '/Library/Frameworks', '/Library/Preferences/Logging', '/private/etc', '/etc', '/dev', '/private/var/db/timezone', '/private/var/db/dyld', '/private/var/db/mds', '/private/var/db/DetachedSignatures']
const DENIED_MACH = ['com.apple.SecurityServer', 'com.apple.securityd', 'com.apple.coreservices.appleevents', 'com.apple.pasteboard.1', 'com.apple.windowserver.active', 'com.apple.ctkd.token-client',
  // LaunchServices: `open` and `lsappinfo` reach launchservicesd, which launches files and apps outside the sandbox
  'com.apple.coreservices.launchservicesd', 'com.apple.lsd.mapdb', 'com.apple.lsd.modifydb', 'com.apple.lsd.open', 'com.apple.lsd.advertisingidentifiers', 'com.apple.coreservices.quarantine-resolver',
  // cfprefsd serves any app's preferences to any process, whatever the file rules say
  'com.apple.cfprefsd.daemon', 'com.apple.cfprefsd.agent']

export interface Grant { path: string; write: boolean }
export interface SandboxSpec { scratch: string; prefixes: string[]; folders: Grant[]; denyPort?: number }

const sub = (xs: string[]) => xs.map((p) => `(subpath "${p}")`).join(' ')

/** The profile text and its -D params for one server. */
export function profile(s: SandboxSpec): { text: string; params: string[] } {
  const params: string[] = []
  const p = (name: string, v: string): string => { params.push('-D', `${name}=${v}`); return `(subpath (param "${name}"))` }
  const rw = [p('SCRATCH', s.scratch), ...s.folders.filter((f) => f.write).map((f, i) => p(`RW${i}`, f.path))]
  const ro = [...s.prefixes.map((x, i) => p(`PFX${i}`, x)), ...s.folders.filter((f) => !f.write).map((f, i) => p(`RO${i}`, f.path))]
  const text = `(version 1)
(allow default)
(deny file-write*)
(allow file-write* ${rw.join(' ')} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))
(deny file-read*)
(allow file-read-metadata)
(allow file-read* (literal "/") ${sub(SYSTEM_READ)})
(allow file-read* ${[...rw, ...ro].join(' ')})
(deny signal (target others))
(allow signal (target self) (target pgrp))
(deny lsopen)
(deny user-preference-write)
(deny network-outbound (remote unix-socket))
(allow network-outbound (literal "/private/var/run/mDNSResponder"))
${s.denyPort ? `(deny network-outbound (remote ip "localhost:${Math.trunc(s.denyPort)}"))\n` : ''}(deny mach-lookup ${DENIED_MACH.map((n) => `(global-name "${n}")`).join(' ')})`
  return { text, params }
}

/** `sandbox-exec` argv up to and including the profile; the command follows. */
export const sandboxArgv = (s: SandboxSpec): string[] => { const { text, params } = profile(s); return [...params, '-p', text] }

const real = (p: string): string => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
const covers = (a: string, b: string): boolean => { const r = path.relative(a, b); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }

/**
 * What the command may read of its own install: the prefix above `bin/` (so `npx` finds npm's lib/), but never the home folder
 * or an ancestor of it, and under home only when it sits two levels down (~/.nvm/versions/node/v20 yes, ~/.local no: just bin/).
 */
export function installPrefixes(cmdPath: string, home = os.homedir()): string[] {
  const h = real(home)
  const out = new Set<string>()
  const add = (dir: string, onlyFile?: string) => out.add(covers(dir, h) ? onlyFile ?? dir : dir) // a dir that holds the home folder is never granted whole
  const bin = real(path.dirname(cmdPath))
  const parent = path.dirname(bin)
  const deepEnough = !covers(h, parent) || path.relative(h, parent).split(path.sep).length >= 2
  if (path.basename(bin) === 'bin' && parent !== '/' && !covers(parent, h) && deepEnough) out.add(parent)
  else if (covers(bin, h)) out.add(real(cmdPath))
  else out.add(bin)
  const target = real(cmdPath)
  if (![...out].some((d) => covers(d, target))) add(path.dirname(target), target)
  return [...out]
}
