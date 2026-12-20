import { existsSync } from 'node:fs'
import { arch, homedir, release, totalmem } from 'node:os'
import type { BoxRuntimeInfo } from '@boathouse/protocol'
import { findCli, spawnCli, type CliResult } from './backend.js'

export type Exec = (bin: string, args: string[], o?: { timeoutMs?: number; onLine?(line: string): void }) => Promise<CliResult>
export interface Deps { exec: Exec; find(name: string): string | undefined; exists(path: string): boolean; sleep(ms: number): Promise<void>; now(): number; /** Injectable so the Linux branch is testable on a Mac. */ platform?: NodeJS.Platform }
const plat = (d: Deps): NodeJS.Platform => d.platform ?? process.platform

/** Run a CLI to the end. A timeout kills it and reports `code: null`; a missing binary reports 127. Never rejects. */
export const exec: Exec = (bin, args, o = {}) => new Promise((resolve) => {
  let child: ReturnType<typeof spawnCli>
  try { child = spawnCli(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }) } catch (e) { const m = (e as Error).message; return resolve({ stdout: '', stderr: m, combined: m, code: 1 }) } // sealed server
  let out = '', err = '', both = '', buf = ''
  const take = (cap: 'out' | 'err') => (b: Buffer) => {
    const s = b.toString('utf8')
    if (cap === 'out' && out.length < 20_000) out += s
    if (cap === 'err' && err.length < 20_000) err += s
    if (both.length < 40_000) both += s
    if (!o.onLine) return
    const parts = (buf + s).split(/\r\n|\n|\r/)
    buf = parts.pop()!
    for (const l of parts) if (l.trim()) o.onLine(l)
  }
  child.stdout?.on('data', take('out'))
  child.stderr?.on('data', take('err'))
  const timer = o.timeoutMs ? setTimeout(() => child.kill('SIGKILL'), o.timeoutMs) : undefined
  const done = (code: number | null, extra = '') => { clearTimeout(timer); resolve({ stdout: out, stderr: err + extra, combined: both + extra, code }) }
  child.on('error', (e) => done((e as NodeJS.ErrnoException).code === 'ENOENT' ? 127 : 1, e.message))
  child.on('close', (code) => done(code))
})

export const realDeps: Deps = { exec, find: (n) => findCli(n), exists: existsSync, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now }

const PROBE_MS = 5_000
const probe = async (d: Deps, bin: string, args: string[]) => (await d.exec(bin, args, { timeoutMs: PROBE_MS })).code === 0

/** A saved `apple-container` choice (copied from a Mac) runs on Docker anywhere else: the CLI only exists on macOS. */
export const effectiveSandbox = (chosen: string, platform: NodeJS.Platform = process.platform): string => (chosen === 'apple-container' && platform !== 'darwin' ? 'docker' : chosen)

// Linux has no app to open and no package manager we may drive, and installing needs sudo: say the exact commands instead.
export const LINUX_DOCKER_INSTALL = [
  "Docker isn't installed on this computer. On Ubuntu, run:",
  '  sudo apt-get update && sudo apt-get install -y docker.io',
  '  sudo systemctl enable --now docker',
  '  sudo usermod -aG docker $USER',
  'Then log out and back in, restart the Tabs server from that new login (the docker group only applies to new sessions), and check again.',
].join('\n')
export const LINUX_DOCKER_START = 'Docker is installed but not running. On Ubuntu, run: sudo systemctl enable --now docker, then check again.'
export const LINUX_DOCKER_GROUP = "Docker is running, but this user can't use it. Run: sudo usermod -aG docker $USER, then log out and back in and restart the Tabs server from that new login (the docker group only applies to new sessions)."


/** Which container runtimes are installed, and is each one answering? Every probe has a short timeout. */
export async function detect(d: Deps = realDeps): Promise<BoxRuntimeInfo[]> {
  const mac = plat(d) === 'darwin'
  const apple = mac && !!d.find('container'), docker = !!d.find('docker')
  const [ar, dr] = await Promise.all([apple && probe(d, 'container', ['system', 'status']), docker && probe(d, 'docker', ['info'])])
  const flavor: BoxRuntimeInfo['flavor'] = !mac ? undefined : d.find('colima') ? 'colima'
    : d.find('orb') || d.exists(`${homedir()}/.orbstack`) ? 'orbstack'
    : d.exists('/Applications/Docker.app') ? 'docker-desktop' : undefined
  const names = { colima: 'Colima', orbstack: 'OrbStack', 'docker-desktop': 'Docker Desktop' }
  return [
    { id: 'apple-container', label: 'Apple containers', installed: apple, running: ar },
    { id: 'docker', label: flavor ? `Docker (${names[flavor]})` : 'Docker', installed: docker, running: dr, ...(flavor ? { flavor } : {}) },
  ]
}

/** Colima's VM defaults to 2 GB, one box. Half the Mac's memory, 4 to 12 GB: room for the box cap (see createDockerBox) without starving macOS. */
export const colimaMemoryGb = (total: number = totalmem()): number => Math.min(12, Math.max(4, Math.floor(total / 1024 ** 3 / 2)))

const lastLine = (s: string) => s.trim().split('\n').pop()?.trim() ?? ''

/** Start a stopped runtime and wait until it answers. Returns an owner-readable error, or undefined when it is up. Total time capped at `limitMs`. */
export async function startRuntime(r: BoxRuntimeInfo, d: Deps = realDeps, limitMs = 180_000): Promise<string | undefined> {
  const end = d.now() + limitMs
  if (plat(d) !== 'darwin') {
    if (r.id === 'apple-container') return 'Apple containers only run on a Mac. Bot computers use Docker here.'
    // `docker info` says why it failed: a socket the user may not open is a group problem, not a stopped daemon.
    const p = await d.exec('docker', ['info'], { timeoutMs: PROBE_MS })
    return p.code === 0 ? undefined : /permission denied/i.test(p.combined) ? LINUX_DOCKER_GROUP : LINUX_DOCKER_START
  }
  const kick: [string, string[]] | undefined = r.id === 'apple-container' ? ['container', ['system', 'start', '--enable-kernel-install']]
    : r.flavor === 'colima' ? ['colima', ['start', '--memory', String(colimaMemoryGb())]]
    : r.flavor === 'orbstack' ? ['open', ['-a', 'OrbStack']]
    : r.flavor === 'docker-desktop' ? ['open', ['-a', 'Docker']] : undefined
  // ponytail: a bare docker CLI with no known app behind it (remote context, Podman shim) cannot be started from here.
  if (!kick) return "Docker is installed but not running, and Tabs doesn't know how to start it. Start it, then check again."
  const res = await d.exec(kick[0], kick[1], { timeoutMs: limitMs })
  if (res.code === null) return `${r.label} took too long to start.`
  if (res.code !== 0) return lastLine(res.combined) || `${r.label} would not start.`
  const [bin, args] = r.id === 'apple-container' ? ['container', ['system', 'status']] as const : ['docker', ['info']] as const
  while (d.now() < end) {
    if (await probe(d, bin, [...args])) return undefined
    await d.sleep(2_000)
  }
  return `${r.label} took too long to start.`
}

export interface InstallPlan { how: 'brew' | 'download' | 'manual'; label: string; bin: string; args: string[]; /** `manual`: the steps to show instead of running anything. */ instructions?: string }

/** What "Install" does here: Homebrew when present, else open the vendor download page. Apple containers need Apple Silicon and macOS 26+. */
export function installPlan(d: Deps = realDeps, a: string = arch(), darwin: number = Number(release().split('.')[0])): InstallPlan {
  if (plat(d) !== 'darwin') return { how: 'manual', label: 'Show install steps', bin: '', args: [], instructions: LINUX_DOCKER_INSTALL }
  const apple = a === 'arm64' && darwin >= 25 // Darwin 25 = macOS 26
  if (d.find('brew')) return apple
    ? { how: 'brew', label: 'Install Apple containers', bin: 'brew', args: ['install', 'container'] }
    : { how: 'brew', label: 'Install Docker', bin: 'brew', args: ['install', 'colima', 'docker'] }
  return apple
    ? { how: 'download', label: 'Download Apple containers', bin: 'open', args: ['https://github.com/apple/container/releases/latest'] }
    : { how: 'download', label: 'Download OrbStack', bin: 'open', args: ['https://orbstack.dev/download'] }
}

export async function runInstall(p: InstallPlan, d: Deps = realDeps, onLine?: (l: string) => void): Promise<string | undefined> {
  if (p.how === 'manual') return p.instructions // nothing to run; the steps are the "error" the setup row shows
  const res = await d.exec(p.bin, p.args, { timeoutMs: 30 * 60_000, onLine })
  if (res.code === null) return 'The install took too long.'
  return res.code === 0 ? undefined : lastLine(res.combined) || 'The install failed.'
}

/** Provider to select when the owner chose none: Apple containers if that is all there is. An existing Docker install keeps Docker (the Bots' volumes live there). */
export const autoProvider = (rs: BoxRuntimeInfo[], explicit?: string): 'apple-container' | undefined =>
  !explicit && rs.find((r) => r.id === 'apple-container')?.installed && !rs.find((r) => r.id === 'docker')?.installed ? 'apple-container' : undefined
