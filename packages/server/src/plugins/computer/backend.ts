import { spawn, type ChildProcessWithoutNullStreams, type SpawnOptions } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import { totalmem } from 'node:os'
import { offline } from '../../offline.js'
import { binDirs } from '../../sandbox/bindirs.js'

/** What `docker` prints and what the box manager already reads. Apple's CLI is translated into this shape. */
export interface CliResult {
  stdout: string
  stderr: string
  combined: string
  code: number | null
  /** More came out than was kept: the middle of the output is missing. */
  cut?: boolean
}

export interface ComputerBackend {
  kind: 'docker' | 'apple-container'
  /** Executable on PATH. */
  bin: string
  installed(): boolean
  /**
   * Docker-shaped argv in, this CLI's argv out.
   * `reply` answers without spawning (Apple has no shared-VM `info`, and no `rename`).
   */
  prepare(args: string[]): { args: string[]; reply?: undefined } | { reply: CliResult; args?: undefined }
  /** Map this CLI's output back onto the docker-shaped result the box manager reads. */
  normalize(args: string[], result: CliResult): CliResult
}

export { binDirs }

const seen = new Map<string, { at: number; path: string; found?: string }>()

/** Absolute path of executable `name` on PATH, else in `binDirs()`. Cached for 30s per PATH value. Status is read on every render and turn. */
export function findCli(name: string, dirs?: string[]): string | undefined {
  if (name.includes('/')) return name
  if (offline()) return name === 'docker' ? name : undefined // sealed server: docker only *looks* installed so box tools and their approval cards stay offered; spawnCli refuses to run it
  const pathEnv = `${process.env.PATH ?? ''}${delimiter}${binDirs().join(delimiter)}`
  const hit = !dirs && seen.get(name)
  if (hit && hit.path === pathEnv && Date.now() - hit.at < 30_000) return hit.found
  const exe = process.platform === 'win32' ? `${name}.exe` : name
  const found = (dirs ?? pathEnv.split(delimiter)).filter(Boolean).map((d) => join(d, exe)).find((f) => { try { accessSync(f, constants.X_OK); return true } catch { return false } })
  if (!dirs) seen.set(name, { at: Date.now(), path: pathEnv, found })
  return found
}

export const cliOnPath = (name: string): boolean => !!findCli(name)

/** Child env whose PATH also holds `binDirs()`: docker credential helpers and colima look their own tools up there. */
export const cliEnv = (): NodeJS.ProcessEnv => ({ ...process.env, PATH: [process.env.PATH, ...binDirs()].filter(Boolean).join(delimiter) })

/** Spawn a CLI by its resolved absolute path (falls back to the bare name) with `cliEnv()`. */
export const spawnCli = (bin: string, args: string[], o: SpawnOptions = {}): ChildProcessWithoutNullStreams => {
  if (offline()) throw new Error(`Can't run ${bin}: this server is sealed (BOATHOUSE_FAKE_PROVIDER=1) and starts no container runtime.`)
  return spawn(findCli(bin) ?? bin, args, { ...o, env: cliEnv() }) as ChildProcessWithoutNullStreams // ponytail: typed for the usual all-pipes call; a caller that ignores stdin must not touch child.stdin
}

export const containerInstalled = (): boolean => cliOnPath('container')

const same = (args: string[]) => ({ args })

export const dockerBackend: ComputerBackend = {
  kind: 'docker',
  bin: 'docker',
  installed: () => cliOnPath('docker'),
  prepare: same,
  normalize: (_args, result) => result,
}

const DROP = new Set(['--security-opt', '--pids-limit'])

/** Apple's memory parser wants an upper-case unit (`2G`, `512M`). */
const mem = (v: string): string => v.replace(/([kmgtp])b?$/i, (_m, u: string) => u.toUpperCase())

function prepareRun(args: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (DROP.has(a)) { i++; continue }
    if ((a === '--memory' || a === '--shm-size') && args[i + 1]) { out.push(a, mem(args[++i]!)); continue }
    out.push(a)
  }
  return out
}

function dropTemplate(args: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-f' || args[i] === '--format') { i++; continue }
    out.push(args[i]!)
  }
  return out
}

function rows(stdout: string): Record<string, unknown>[] {
  try {
    const v = JSON.parse(stdout) as unknown
    if (Array.isArray(v)) return v.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
    if (v && typeof v === 'object') return [v as Record<string, unknown>]
  } catch { /* a failed command prints text, not JSON */ }
  return []
}

function stateOf(row: Record<string, unknown>): string {
  const s = row.status
  if (typeof s === 'string') return s
  if (s && typeof s === 'object' && typeof (s as { state?: unknown }).state === 'string') return (s as { state: string }).state
  return ''
}

function config(row: Record<string, unknown>): Record<string, unknown> {
  const c = row.configuration
  return c && typeof c === 'object' ? c as Record<string, unknown> : {}
}

function imageOf(row: Record<string, unknown>): string {
  const img = config(row).image
  if (typeof img === 'string') return img
  if (img && typeof img === 'object' && typeof (img as { reference?: unknown }).reference === 'string') return (img as { reference: string }).reference
  return ''
}

function digestOf(row: Record<string, unknown>): string {
  const img = config(row).image
  const holder = img && typeof img === 'object' ? img : config(row)
  const d = (holder as { descriptor?: { digest?: unknown } }).descriptor?.digest
  return typeof d === 'string' ? d : ''
}

/** Docker's own names for them. A named volume has no `source` that is a path of this computer's. */
const sourcesOf = (row: Record<string, unknown>): { Source?: unknown; Destination?: unknown }[] => {
  const m = config(row).mounts
  return Array.isArray(m) ? m.map((x: { source?: unknown; destination?: unknown; target?: unknown } | null) => ({ Source: x?.source, Destination: x?.destination ?? x?.target })) : []
}

function mountsOf(row: Record<string, unknown>): string {
  const m = config(row).mounts
  if (!Array.isArray(m)) return ''
  const dests = m.map((x) => {
    if (!x || typeof x !== 'object') return ''
    const o = x as { destination?: unknown; target?: unknown }
    const d = o.destination ?? o.target
    return typeof d === 'string' ? d : ''
  }).filter(Boolean)
  return dests.length ? `${dests.join(' ')} ` : ''
}

function labelsOf(row: Record<string, unknown>): Record<string, string> {
  const l = config(row).labels
  if (!l || typeof l !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(l)) if (typeof v === 'string') out[k] = v
  return out
}

function idOf(row: Record<string, unknown>): string {
  const id = config(row).id ?? row.id
  return typeof id === 'string' ? id : ''
}

function labelFilter(args: string[]): { key: string; value: string } | undefined {
  const i = args.indexOf('--filter')
  const raw = i >= 0 ? args[i + 1] : undefined
  if (!raw?.startsWith('label=')) return undefined
  const body = raw.slice('label='.length)
  const eq = body.indexOf('=')
  return eq < 0 ? { key: body, value: '' } : { key: body.slice(0, eq), value: body.slice(eq + 1) }
}

const absent = (result: CliResult): CliResult => ({ ...result, code: result.code === 0 ? 1 : result.code, stderr: 'No such container' })

export const appleBackend: ComputerBackend = {
  kind: 'apple-container',
  bin: 'container',
  installed: containerInstalled,
  prepare(args) {
    if (args[0] === 'info') return { reply: { stdout: String(totalmem()), stderr: '', combined: '', code: 0 } }
    // ponytail: no `container rename`. Legacy grokbot-box names are Docker's; an Apple container is created under its boathouse name.
    if (args[0] === 'rename') return { reply: { stdout: '', stderr: 'container rename is not supported', combined: '', code: 1 } }
    // `volume ls -q` -> `volume list --quiet` (checked on container 1.8.0, see apple-container.live.test.ts).
    if (args[0] === 'volume' && args[1] === 'ls') return { args: ['volume', 'list', '--quiet'] }
    if (args[0] === 'rm') return { args: ['delete', ...args.slice(1)] }
    if (args[0] === 'volume' && args[1] === 'rm') return { args: ['volume', 'delete', ...args.slice(2).filter((a) => a !== '-f')] }
    if (args[0] === 'top') return { args: ['exec', args[1]!, 'ps', '-eo', 'args'] }
    if (args[0] === 'ps') return { args: ['list', '--format', 'json'] }
    if (args[0] === 'image' && args[1] === 'inspect') return { args: dropTemplate(args) }
    if (args[0] === 'inspect') return { args: ['inspect', args[args.length - 1]!] }
    if (args[0] === 'run' || args[0] === 'create') return { args: prepareRun(args) }
    return { args }
  },
  normalize(args, result) {
    if ((args[0] === 'inspect' || args[0] === 'stop' || args[0] === 'rm') && result.code !== 0 && /not found|no such/i.test(`${result.stderr}\n${result.stdout}`)) return absent(result)
    if (args[0] === 'inspect' && args[1] === '-f') {
      const row = rows(result.stdout)[0]
      if (!row) return absent(result)
      const tmpl = args[2] ?? ''
      if (tmpl.includes('State.Running')) return { ...result, stdout: stateOf(row) === 'running' ? 'true' : 'false', code: 0 }
      // Apple has no image ID on a container; the image descriptor digest is the same value `image inspect` reports as the id.
      if (tmpl.includes('{{.Image}}')) return { ...result, stdout: digestOf(row), code: 0 }
      if (tmpl.includes('Config.Image')) return { ...result, stdout: imageOf(row), code: 0 }
      if (tmpl.includes('json .Mounts')) return { ...result, stdout: JSON.stringify(sourcesOf(row)), code: 0 }
      if (tmpl.includes('Mounts') || tmpl.includes('Destination')) return { ...result, stdout: mountsOf(row), code: 0 }
    }
    if (args[0] === 'image' && args[1] === 'inspect' && args[2] === '-f' && (args[3] ?? '').includes('.Id')) {
      const row = rows(result.stdout)[0]
      return row ? { ...result, stdout: digestOf(row), code: 0 } : result
    }
    if (args[0] === 'ps') {
      const want = labelFilter(args)
      const names = rows(result.stdout).filter((r) => stateOf(r) === 'running' && (!want || labelsOf(r)[want.key] === want.value)).map(idOf).filter(Boolean)
      return { ...result, stdout: names.length ? `${names.join('\n')}\n` : '' }
    }
    // ponytail: `container` has no `top`. `ps` inside the VM includes itself; drop that line so an idle `sleep infinity` still looks idle.
    if (args[0] === 'top') {
      const lines = result.stdout.split('\n').map((l) => l.trim()).filter((l) => l && l !== 'ARGS' && l !== 'COMMAND' && !/(^|\/)ps(\s|$)/.test(l))
      return { ...result, stdout: `ARGS\n${lines.join('\n')}\n` }
    }
    return result
  },
}

export function wrapBackend<O>(backend: ComputerBackend, raw: (args: string[], o?: O) => Promise<CliResult>): (args: string[], o?: O) => Promise<CliResult> {
  return (args, o) => {
    const spec = backend.prepare(args)
    if (spec.reply) return Promise.resolve(spec.reply)
    return raw(spec.args, o).then((r) => backend.normalize(args, r))
  }
}
