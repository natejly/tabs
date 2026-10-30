import { createHash, randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resourcePath } from '../resources.js'

/**
 * App-managed, pinned deck toolchain at `<dataRoot>/runtimes/deck`: a python venv (python-pptx), a node_modules (pptxgenjs) and the
 * machine's LibreOffice (detected, never downloaded). `deck.lock.json` records tree hashes; every use re-checks them and refuses on any difference.
 * Regenerate the python lock with `node gen-lock.mjs`; the node lock is package-lock.json (`npm install --package-lock-only`).
 */
export const LOCK_VERSION = 1
export interface SofficeInfo { path: string; root: string; version: string; sha256: string }
export interface DeckLock {
  version: number
  python: { base_prefix: string; treeSha256: string }
  node: { bin: string; treeSha256: string }
  soffice: SofficeInfo | null
  installedAt: string
}
export interface ExecOpts { cwd?: string; env?: Record<string, string>; timeoutMs?: number }
export interface DeckDeps {
  exec?: (cmd: string, args: string[], o: ExecOpts) => Promise<{ stdout: string }>
  /** Absolute path of a soffice executable, or null. */
  findSoffice?: () => string | null
  /** Absolute path of a program on PATH, or null. */
  which?: (name: string) => string | null
}
export class DeckIntegrityError extends Error {
  constructor(why: string) { super(`The deck toolchain failed its integrity check (${why}); it was not used and not reinstalled.`) }
}
export const SOFFICE_MISSING = 'LibreOffice not installed; install it from libreoffice.org to render decks'

// Lock files and py/ scripts: beside this file from source, in Resources/deck when packaged (the server is one bundle there).
export const DECK_FILES = process.env.BOATHOUSE_RESOURCES ? resourcePath('deck') : path.dirname(new URL(import.meta.url).pathname)
export const deckRuntimeDir = (dataRoot: string) => path.join(dataRoot, 'runtimes', 'deck')
const LOCK = 'deck.lock.json'

const defExec: NonNullable<DeckDeps['exec']> = (cmd, args, o) => new Promise((res, rej) => {
  execFile(cmd, args, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs ?? 600_000, maxBuffer: 16 << 20 }, (e, stdout, stderr) => e ? rej(new Error(`${cmd} ${args.slice(0, 3).join(' ')} failed: ${String(stderr || e.message).slice(-500)}`)) : res({ stdout }))
})
const defWhich = (name: string): string | null => {
  for (const d of (process.env.PATH ?? '').split(path.delimiter)) { const p = path.join(d, name); try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p } catch { /* next */ } }
  return null
}
const defFindSoffice = (): string | null => {
  const mac = '/Applications/LibreOffice.app/Contents/MacOS/soffice'
  if (process.platform === 'darwin') return fs.existsSync(mac) ? mac : null
  return defWhich('soffice') ?? defWhich('libreoffice')
}

/** Deterministic hash of a tree: sorted relative paths, file bytes, symlink targets; bytecode is skipped. */
export function treeHash(dir: string): string {
  const h = createHash('sha256')
  const walk = (rel: string) => {
    for (const n of fs.readdirSync(path.join(dir, rel)).sort()) {
      if (n === '__pycache__' || n.endsWith('.pyc')) continue
      const r = path.join(rel, n), abs = path.join(dir, r), st = fs.lstatSync(abs)
      if (st.isSymbolicLink()) h.update(`l\0${r}\0${fs.readlinkSync(abs)}\0`)
      else if (st.isDirectory()) { h.update(`d\0${r}\0`); walk(r) }
      else if (st.isFile()) h.update(`f\0${r}\0${st.mode & 0o111 ? 'x' : '-'}\0`).update(fs.readFileSync(abs)).update('\0')
      else h.update(`o\0${r}\0`)
    }
  }
  walk('')
  return h.digest('hex')
}
export const fileHash = (f: string) => createHash('sha256').update(fs.readFileSync(f)).digest('hex')

/** Re-hash everything and compare with deck.lock.json. Throws DeckIntegrityError; returns the lock when sound. */
// ponytail: no per-process cache, so each use re-hashes venv+node (about a second); add an mtime-keyed cache if builds feel slow.
export function verifyDeckRuntime(rt: string): DeckLock {
  let lock: DeckLock
  try { lock = JSON.parse(fs.readFileSync(path.join(rt, LOCK), 'utf8')) as DeckLock } catch { throw new DeckIntegrityError('deck.lock.json missing or unreadable') }
  if (lock?.version !== LOCK_VERSION || !lock.python?.treeSha256 || !lock.node?.treeSha256) throw new DeckIntegrityError('deck.lock.json is malformed')
  const safe = (f: () => string, what: string) => { try { return f() } catch { throw new DeckIntegrityError(`${what} is missing`) } }
  if (safe(() => treeHash(path.join(rt, 'venv')), 'python environment') !== lock.python.treeSha256) throw new DeckIntegrityError('python environment changed')
  if (safe(() => treeHash(path.join(rt, 'node')), 'node modules') !== lock.node.treeSha256) throw new DeckIntegrityError('node modules changed')
  if (lock.soffice && safe(() => fileHash(lock.soffice!.path), 'LibreOffice') !== lock.soffice.sha256) throw new DeckIntegrityError('LibreOffice changed')
  return lock
}

/** Why rendering is unavailable, or null when LibreOffice is recorded. */
export const renderStatus = (lock: DeckLock): string | null => lock.soffice ? null : SOFFICE_MISSING

async function detectSoffice(deps: Required<DeckDeps>, env: Record<string, string>): Promise<SofficeInfo | null> {
  const found = deps.findSoffice()
  if (!found) return null
  const real = fs.realpathSync(found)
  const app = /^(.*?\.app)\//.exec(real)?.[1]
  const root = app ?? path.dirname(path.dirname(real))
  let version = ''
  if (app) version = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)</.exec(fs.readFileSync(path.join(app, 'Contents', 'Info.plist'), 'utf8'))?.[1] ?? ''
  if (!version) version = (await deps.exec(found, ['--headless', '--version'], { env, timeoutMs: 60_000 }).catch(() => ({ stdout: '' }))).stdout.trim() || 'unknown'
  return { path: real, root, version, sha256: fileHash(real) }
}

async function install(rt: string, deps: Required<DeckDeps>): Promise<void> {
  const parent = path.dirname(rt)
  fs.mkdirSync(parent, { recursive: true, mode: 0o700 })
  const stage = `${rt}.staging-${randomBytes(4).toString('hex')}`
  const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'deck-install-'))
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmp, TMPDIR: tmp, PYTHONDONTWRITEBYTECODE: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_CACHE_DIR: '1', npm_config_cache: path.join(tmp, 'npm'), npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' }
  const py = deps.which('python3'), node = deps.which('node'), npm = deps.which('npm')
  try {
    if (!py) throw new Error('python3 is not installed')
    if (!node || !npm) throw new Error('node and npm are required to install the deck toolchain')
    fs.mkdirSync(stage, { mode: 0o700 })
    await deps.exec(py, ['-m', 'venv', path.join(stage, 'venv')], { env })
    await deps.exec(path.join(stage, 'venv', 'bin', 'pip'), ['install', '--no-deps', '--require-hashes', '--only-binary=:all:', '--no-compile', '-r', path.join(DECK_FILES, 'requirements.lock.txt')], { env })
    fs.mkdirSync(path.join(stage, 'node'))
    for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(DECK_FILES, f), path.join(stage, 'node', f))
    await deps.exec(npm, ['ci', '--ignore-scripts', '--omit=dev'], { cwd: path.join(stage, 'node'), env })
    fs.rmSync(rt, { recursive: true, force: true }) // only reached with no lock: an interrupted install
    fs.renameSync(stage, rt)
    // Hashed after the rename: venv scripts embed their own path.
    const base = (await deps.exec(path.join(rt, 'venv', 'bin', 'python'), ['-c', 'import sys,os;print(os.path.realpath(sys.base_prefix))'], { env })).stdout.trim()
    const lock: DeckLock = {
      version: LOCK_VERSION,
      python: { base_prefix: base, treeSha256: treeHash(path.join(rt, 'venv')) },
      node: { bin: fs.realpathSync(node), treeSha256: treeHash(path.join(rt, 'node')) },
      soffice: await detectSoffice(deps, env),
      installedAt: new Date().toISOString(),
    }
    fs.writeFileSync(path.join(rt, LOCK), JSON.stringify(lock, null, 2))
  } catch (e) {
    fs.rmSync(rt, { recursive: true, force: true })
    throw e
  } finally {
    fs.rmSync(stage, { recursive: true, force: true })
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

const inflight = new Map<string, Promise<void>>()
/** Install once (lazily), then verify. Concurrent callers share one install. A runtime that exists with a lock is only ever verified, never replaced. */
export async function ensureDeckRuntime(dataRoot: string, deps: DeckDeps = {}): Promise<{ rt: string; lock: DeckLock }> {
  const rt = deckRuntimeDir(dataRoot)
  const d: Required<DeckDeps> = { exec: deps.exec ?? defExec, findSoffice: deps.findSoffice ?? defFindSoffice, which: deps.which ?? defWhich }
  if (!fs.existsSync(path.join(rt, LOCK))) {
    let p = inflight.get(rt)
    if (!p) { p = install(rt, d).finally(() => inflight.delete(rt)); inflight.set(rt, p) }
    await p
  }
  return { rt, lock: verifyDeckRuntime(rt) }
}
