import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { offline } from '../../offline.js'
import { findBinary } from './agents.js'

/**
 * The ACP Registry (the public index of agents), read only when the owner opens "Browse agents". Nothing here installs, downloads or runs anything:
 * an entry becomes a form fill (name, command, args) plus the install command for the owner to run in Terminal. Everything from the index is untrusted
 * text: an entry is shown only when every field passes the strict checks below, and an entry that fails is dropped whole.
 */
export const REGISTRY_URL = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json'
export const TEST_FILE = 'BOATHOUSE_ACP_REGISTRY_FILE' // test seam: a local index instead of the network
export const MAX_BYTES = 5_000_000
export const MAX_ENTRIES = 500
const TTL_MS = 60 * 60_000

/** Adapters for agents Boathouse already connects natively with real approvals: hidden from Browse, with a note. */
const NATIVE = /^(claude|claude-code|claude-acp|claude-code-acp|claude-agent-acp|codex|codex-acp)$/i
export const NATIVE_NOTE = 'Claude Code and Codex are not listed here: use the built-in Claude Code / Codex connection.'

export interface RegistryEntry { id: string; name: string; description: string; version: string; command: string; args: string[]; /** What the owner runs in Terminal to install it. */ install: string; installed: boolean; /** The package and its installer: "installed" means the binary lives inside that package's own install dir. */ pkg: string; kind: 'npx' | 'uvx' }

const PLAIN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const ID = /^[a-z0-9][a-z0-9._-]{0,127}$/
const VERSION = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
const ARG = /^[A-Za-z0-9_@%+=:,./-]+$/
const PKG_NAME = /^(?:@[a-z0-9][a-z0-9._-]*\/)?([a-z0-9][a-z0-9._-]*)$/i
/** Commands that run something else, and plain system utilities: an agent entry has to be an agent binary (a package called `sh` or `rm` would run any args). */
const LAUNCHER = new RegExp(`^(${['npx', 'uvx', 'uv', 'bunx', 'pnpm', 'pnpx', 'yarn', 'npm', 'pipx', 'dlx', 'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'pwsh', 'powershell', 'env', 'sudo', 'doas', 'su', 'node', 'deno', 'bun', 'tsx', 'ts-node', 'ts-node-esm', 'nodemon', 'python[0-9.]*', 'pip[0-9.]*', 'ruby', 'perl', 'php', 'lua', 'java', 'osascript', 'curl', 'wget', 'open', 'eval', 'exec', 'xargs', 'nohup', 'rm', 'rmdir', 'mv', 'cp', 'ln', 'find', 'chmod', 'chown', 'chgrp', 'dd', 'mkfs[a-z0-9.]*', 'mount', 'umount', 'kill', 'killall', 'pkill', 'tar', 'zip', 'unzip', 'git', 'make', 'ssh', 'scp', 'rsync', 'nc', 'ncat', 'socat', 'telnet', 'cat', 'tee', 'sed', 'awk', 'shred', 'truncate', 'security', 'launchctl', 'defaults', 'diskutil', 'hdiutil', 'cargo', 'go'].join('|')})$`, 'i')
/** Arguments that loosen the agent's own approvals or run inline code. */
const RISKY_ARG = /yolo|danger|skip-?perm|bypass|no-?perm|disable-?perm|auto-?approve|allow-all|trust-all|full-auto|approval-mode|permission-mode|unsafe|sandbox[=-]?(off|none|false)|^-[ce]$|^--(eval|exec|command|script)\b/i
/** An argument that is, or assigns, an absolute path (`/`, `/etc`, `--out=/usr`): an agent's launch args name flags, not places on this Mac. */
const absArg = (a: string): boolean => a.startsWith('/') || /=\//.test(a)
const NO_DOTDOT = (s: string): boolean => !s.split('/').includes('..')

/** A command the engine will spawn without a shell: a plain executable name, or an absolute path with no `..` and no characters a shell treats specially. */
export function validCommand(c: unknown): c is string {
  if (typeof c !== 'string' || !c || c.length > 256) return false
  if (c.startsWith('/')) return /^[A-Za-z0-9_@%+=:,./-]+$/.test(c) && NO_DOTDOT(c)
  return c.length <= 128 && PLAIN.test(c) && !c.includes('..')
}
export const validArg = (a: unknown): a is string => typeof a === 'string' && a.length >= 1 && a.length <= 200 && ARG.test(a) && NO_DOTDOT(a)
/** Display text from the index: control, bidi-override and zero-width characters are removed (they can disguise a name), then it must still have something in it. */
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]/g
const text = (v: unknown, max: number): string | undefined => { if (typeof v !== 'string' || v.length > max) return; const t = v.replace(/[\t\n\r]+/g, ' ').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim(); return t }

/** An exact `name@x.y.z` npm spec or `name@x.y.z` / `name==x.y.z` uv spec, split. Anything else (no version, a range, a URL, a path, metacharacters) is undefined. */
function pkg(spec: unknown, kind: 'npx' | 'uvx'): { name: string; version: string } | undefined {
  if (typeof spec !== 'string' || spec.length > 256) return
  const m = kind === 'uvx' ? /^([a-z0-9][a-z0-9._-]*)(?:@|==)(.+)$/i.exec(spec) : /^(@[^@]+|[^@]+)@(.+)$/.exec(spec)
  if (!m || !PKG_NAME.test(m[1]!) || !VERSION.test(m[2]!)) return
  return { name: m[1]!, version: m[2]! }
}

/** One index entry, or undefined when anything about it cannot be validated. Only npx and uvx packages with an exact version are offered (a binary archive would be a download). */
export function parseEntry(raw: unknown): Omit<RegistryEntry, 'installed'> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const e = raw as Record<string, unknown>
  const id = typeof e.id === 'string' && ID.test(e.id) ? e.id : undefined
  const name = text(e.name, 160) || undefined, description = text(e.description ?? '', 1024)
  const version = typeof e.version === 'string' && e.version.length <= 128 && VERSION.test(e.version) ? e.version : undefined
  const d = e.distribution
  if (!id || !name || description === undefined || !version || !d || typeof d !== 'object' || Array.isArray(d)) return
  const dist = d as Record<string, unknown>
  for (const kind of ['npx', 'uvx'] as const) {
    const x = dist[kind]
    if (x === undefined) continue
    if (!x || typeof x !== 'object' || Array.isArray(x)) return
    const o = x as Record<string, unknown>
    const p = pkg(o.package, kind)
    const args = o.args === undefined ? [] : o.args
    if (!p || !Array.isArray(args) || args.length > 16 || !args.every(validArg) || args.some((a) => RISKY_ARG.test(a) || absArg(a))) return
    const command = PKG_NAME.exec(p.name)![1]! // the package's own name is its command name; the owner can edit it before adding
    if (!validCommand(command) || LAUNCHER.test(command)) return
    return { id, name, description, version, command, args: args as string[], pkg: p.name, kind, install: kind === 'npx' ? `npm install -g ${p.name}@${p.version}` : `uv tool install ${p.name}==${p.version}` }
  }
}

/** The entries that validate, at most MAX_ENTRIES, one per id, sorted by name. An index that is not `{ agents: [...] }` is an error, not an empty list. */
export function parseIndex(raw: unknown): Omit<RegistryEntry, 'installed'>[] & { hiddenNative?: number } {
  const list = raw && typeof raw === 'object' ? (raw as { agents?: unknown }).agents : undefined
  if (!Array.isArray(list)) throw new Error('The ACP Registry answered with something unexpected.')
  const seen = new Set<string>()
  const out: Omit<RegistryEntry, 'installed'>[] = []
  let hidden = 0
  for (const r of list.slice(0, MAX_ENTRIES * 2)) {
    const e = parseEntry(r)
    if (e && (NATIVE.test(e.id) || NATIVE.test(e.command))) { hidden++; continue }
    if (e && !seen.has(e.id)) { seen.add(e.id); out.push(e) }
    if (out.length >= MAX_ENTRIES) break
  }
  const sorted: Omit<RegistryEntry, 'installed'>[] & { hiddenNative?: number } = out.sort((a, b) => a.name.localeCompare(b.name))
  if (hidden) sorted.hiddenNative = hidden
  return sorted
}

export const deps = {
  /** The raw index text. Only called when the owner opens Browse. */
  fetchText: async (): Promise<string> => {
    const f = process.env[TEST_FILE]
    if (offline()) { // a sealed test server: a local index (the env var is ignored everywhere else) or nothing, never the network
      if (f) return fs.readFileSync(path.resolve(f), 'utf8')
      throw new Error('The ACP Registry cannot be reached from a sealed server.')
    }
    const r = await fetch(REGISTRY_URL, { signal: AbortSignal.timeout(10_000), redirect: 'error', headers: { accept: 'application/json' } })
    if (!r.ok || !r.body) throw new Error(`The ACP Registry answered ${r.status}.`)
    // Streamed with a byte cap: a hostile or broken server cannot make us hold more than MAX_BYTES.
    const chunks: Buffer[] = []
    let n = 0
    for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) {
      n += c.byteLength
      if (n > MAX_BYTES) { await r.body.cancel().catch(() => undefined); throw new Error('The ACP Registry answer is too large.') }
      chunks.push(Buffer.from(c))
    }
    return Buffer.concat(chunks).toString('utf8')
  },
  now: Date.now,
}

let cache: { at: number; entries: Omit<RegistryEntry, 'installed'>[]; note?: string } | undefined // memory only, never written to disk
export const clearRegistryCache = (): void => void (cache = undefined)

/** The install roots, found once (async) and cached: npm's global `node_modules` (from `npm prefix -g`, plus the usual prefixes) and uv's tools dir. */
export interface InstallRoots { npm: string[]; uv: string[] }
let rootsP: Promise<InstallRoots> | undefined
export const resetInstallRoots = (): void => void (rootsP = undefined)
const run = (cmd: string, args: string[]): Promise<string | undefined> => new Promise((resolve) => { try { execFile(cmd, args, { timeout: 5000, encoding: 'utf8', killSignal: 'SIGKILL' }, (e, out) => resolve(e ? undefined : String(out).trim().split('\n').pop())) } catch { resolve(undefined) } })
const rp = (p: string): string => { try { return fs.realpathSync(p) } catch { return p } }
export function installRoots(): Promise<InstallRoots> {
  return (rootsP ??= (async () => {
    const home = os.homedir()
    const prefix = offline() ? undefined : await run('npm', ['prefix', '-g'])
    const npm = [prefix && path.isAbsolute(prefix) ? path.join(prefix, 'lib/node_modules') : '', '/opt/homebrew/lib/node_modules', '/usr/local/lib/node_modules', path.join(home, '.npm-global/lib/node_modules')].filter(Boolean)
    const uvDir = offline() ? undefined : await run('uv', ['tool', 'dir'])
    const uv = [process.env.UV_TOOL_DIR, uvDir && path.isAbsolute(uvDir) ? uvDir : '', path.join(process.env.XDG_DATA_HOME || path.join(home, '.local/share'), 'uv/tools')].filter((x): x is string => !!x)
    return { npm: npm.map(rp), uv: uv.map(rp) }
  })())
}

/** Installed only when the binary on this Mac sits inside that package's own directory under the npm global prefix or uv's tools dir: a same-named binary from a repo's node_modules, a nested dependency or anywhere else proves nothing. */
export function installedFrom(e: { command: string; pkg: string; kind: 'npx' | 'uvx' }, roots: InstallRoots): boolean {
  const bin = findBinary(e.command)
  if (!bin) return false
  let real: string
  try { real = fs.realpathSync(bin) } catch { return false }
  return (e.kind === 'npx' ? roots.npm : roots.uv).some((r) => real.startsWith(`${path.join(r, e.pkg)}${path.sep}`))
}

export async function browse(fresh = false): Promise<{ entries: RegistryEntry[]; note?: string }> {
  if (!cache || fresh || deps.now() - cache.at > TTL_MS) {
    let raw: unknown
    try { raw = JSON.parse(await deps.fetchText()) } catch (e) { throw new Error(e instanceof SyntaxError ? 'The ACP Registry answered with something unexpected.' : e instanceof Error ? e.message : 'The ACP Registry could not be reached.') }
    const entries = parseIndex(raw)
    cache = { at: deps.now(), entries: [...entries], ...(entries.hiddenNative ? { note: NATIVE_NOTE } : {}) }
  }
  const roots = await installRoots()
  return { entries: cache.entries.map((e) => ({ ...e, installed: installedFrom(e, roots) })), ...(cache.note ? { note: cache.note } : {}) }
}
