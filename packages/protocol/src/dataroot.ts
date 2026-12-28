import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { join, resolve, sep } from 'node:path'

export const DATA_DIR = '.boathouse'
/** Previous data directory. Used when it already has data and the new directory does not. */
export const LEGACY_DATA_DIR = '.grokbot-clone'

/** The DB is the data. server.json and settings.json are written on every boot, so a stray start would fake "data". */
const hasData = (dir: string) => existsSync(join(dir, 'server.db'))
/** Written into the new dir by the owner's (future) migration; until it exists the legacy dir stays the data root. */
export const MIGRATED_MARKER = '.migrated-from-grokbot-clone'
const migrated = (home: string) => existsSync(join(home, DATA_DIR, MIGRATED_MARKER))

/**
 * Explicit BOATHOUSE_DATA_ROOT, else GROKBOT_DATA_ROOT, else ~/.boathouse.
 * A legacy ~/.grokbot-clone with data wins until ~/.boathouse has the migration marker, whatever else ~/.boathouse holds
 * (a stray boot without BOATHOUSE_DATA_ROOT creates files there and must not hide the owner's chats). Nothing is moved here.
 * A unit test that names no folder gets one of its own process: never the owner's data. The app is Electron and starts its server and daemon with an explicit root, so it cannot end up there.
 */
export function resolveDataRoot(env: NodeJS.ProcessEnv = process.env, home?: string): string {
  const explicit = env.BOATHOUSE_DATA_ROOT || env.GROKBOT_DATA_ROOT
  if (explicit) return explicit
  if (env === process.env && home === undefined && env.NODE_TEST_CONTEXT && !process.versions.electron) return join(tmpdir(), `boathouse-test-${process.pid}-${Math.round(performance.timeOrigin)}`)
  home ??= homedir()
  if (hasData(join(home, LEGACY_DATA_DIR)) && !migrated(home)) return join(home, LEGACY_DATA_DIR)
  return join(home, DATA_DIR)
}

/** Short stable id of a data root (hash of the path, not secret). The server serves it on /health so the desktop can tell its own server from a stray one on the same port. */
export const dataRootId = (root: string): string => createHash('sha256').update(resolve(root)).digest('hex').slice(0, 12)

/**
 * `<dataRoot>/server-at.json`, written at start by the server that uses this folder: the port it listens on (a login service has no PORT) and the data-root id it answers with (it may know the folder by another path, a symlink).
 * Hints for programs on this computer; who answers there still proves itself. `path` is the folder it was written in: a copy of the folder carries the note along, and there it is about the original's server.
 */
export interface ServerAt { port: number; id: string }
export const SERVER_AT_FILE = 'server-at.json'
const realPath = (root: string): string => realpathSync.native(root)
export const writeServerAt = (root: string, port: number): void => writeFileSync(join(root, SERVER_AT_FILE), JSON.stringify({ port, id: dataRootId(root), path: realPath(root) }), { mode: 0o600 })
export function serverAt(root: string): ServerAt | undefined {
  try {
    const { port, id, path } = JSON.parse(readFileSync(join(root, SERVER_AT_FILE), 'utf8')) as Partial<ServerAt> & { path?: unknown }
    return Number.isInteger(port) && port! > 0 && port! < 65536 && typeof id === 'string' && path === realPath(root) ? { port: port!, id } : undefined
  } catch { return undefined }
}

/** One loud line when both folders hold a DB and no marker says which won: new data may be splitting. Null otherwise. */
export function dataRootWarning(env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  if (env.BOATHOUSE_DATA_ROOT || env.GROKBOT_DATA_ROOT) return null
  const next = join(home, DATA_DIR)
  const prev = join(home, LEGACY_DATA_DIR)
  if (!hasData(prev) || !hasData(next) || migrated(home)) return null
  return `DATA ROOT WARNING: both ${prev} and ${next} hold data; using ${prev}. Merge or remove ${next}, then create ${join(next, MIGRATED_MARKER)} to switch.`
}

/** True when `cwd` is inside the signed app bundle (`resources` or any `*.app/Contents`): a relative write there breaks the codesign seal. */
export function inAppBundle(cwd: string, resources = process.env.BOATHOUSE_RESOURCES): boolean {
  const c = resolve(cwd)
  const r = resources ? resolve(resources) : undefined
  return (!!r && (c === r || c.startsWith(r + sep))) || /\.app\/Contents(\/|$)/.test(c)
}

/** Boot guard for the server and daemon: when started inside the bundle, move to the data root and stop Python writing .pyc. Returns the one log line, or null. */
export function leaveAppBundle(root: string, env: NodeJS.ProcessEnv = process.env, cwd = process.cwd(), chdir: (d: string) => void = (d) => process.chdir(d)): string | null {
  if (!inAppBundle(cwd, env.BOATHOUSE_RESOURCES)) return null
  mkdirSync(root, { recursive: true, mode: 0o700 })
  chdir(root)
  env.PYTHONDONTWRITEBYTECODE ??= '1'
  return `cwd ${cwd} is inside the app bundle; moved to ${root}`
}
