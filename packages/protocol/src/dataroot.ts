import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { join, resolve, sep } from 'node:path'

export const DATA_DIR = '.boathouse'
/** Previous data directory. Used when it already has data and the new directory does not. */
export const LEGACY_DATA_DIR = '.grokbot-clone'

const names = (dir: string, re: RegExp): string[] => { try { return readdirSync(dir).filter((n) => re.test(n)).sort() } catch { return [] } }
/** Damaged databases the server moved aside, oldest first (without their -wal/-shm). */
export const damagedDbs = (root: string): string[] => names(root, /^server\.db\.corrupt-.*(?<!-wal|-shm)$/)
/** Complete copies of server.db in `backups/`. */
export const dbCopies = (root: string): string[] => names(join(root, 'backups'), /^server-.*\.db$/)

/** The DB is the data. server.json and settings.json are written on every boot, so a stray start would fake "data". A damaged DB that was moved aside is still this folder's data. */
const hasData = (dir: string) => existsSync(join(dir, 'server.db')) || damagedDbs(dir).length > 0
/** Written into the new dir by the owner's (future) migration; until it exists the legacy dir stays the data root. */
export const MIGRATED_MARKER = '.migrated-from-grokbot-clone'
const migrated = (home: string) => existsSync(join(home, DATA_DIR, MIGRATED_MARKER))

/**
 * Explicit BOATHOUSE_DATA_ROOT, else GROKBOT_DATA_ROOT, else ~/.boathouse.
 * A legacy ~/.grokbot-clone with data wins until ~/.boathouse has the migration marker, whatever else ~/.boathouse holds
 * (a stray boot without BOATHOUSE_DATA_ROOT creates files there and must not hide the owner's chats). Nothing is moved here.
 */
export function resolveDataRoot(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const explicit = env.BOATHOUSE_DATA_ROOT || env.GROKBOT_DATA_ROOT
  if (explicit) return explicit
  const next = join(home, DATA_DIR), prev = join(home, LEGACY_DATA_DIR)
  // Copies alone (the DB itself is gone) count only while the new folder has no DB: after a move by hand they are leftovers.
  if (!migrated(home) && (hasData(prev) || (dbCopies(prev).length > 0 && !hasData(next)))) return prev
  return next
}

/** Short stable id of a data root (hash of the path, not secret). The server serves it on /health so the desktop can tell its own server from a stray one on the same port. */
export const dataRootId = (root: string): string => createHash('sha256').update(resolve(root)).digest('hex').slice(0, 12)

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
