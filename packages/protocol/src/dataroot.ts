import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'

export const DATA_DIR = '.boathouse'
/** Previous data directory. Used when it already has data and the new directory does not. */
export const LEGACY_DATA_DIR = '.grokbot-clone'

const names = (dir: string, re: RegExp): string[] => { try { return readdirSync(dir).filter((n) => re.test(n)).sort() } catch { return [] } }
/** Damaged databases the server moved aside, oldest first (without their -wal/-shm). */
export const damagedDbs = (root: string): string[] => names(root, /^server\.db\.corrupt-.*(?<!-wal|-shm)$/)
/** Complete copies of server.db in `backups/`. */
export const dbCopies = (root: string): string[] => names(join(root, 'backups'), /^server-.*\.db$/)
/** Last write in whole ms, 0 when there is no such file. */
export const writtenAt = (file: string): number => { try { return Math.floor(statSync(file).mtimeMs) } catch { return 0 } }
/** When a damaged file was moved aside or a copy was made: the time in its name (copying the file changes its date), else its date. */
export const madeAt = (file: string): number => {
  const m = /(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3}Z)/.exec(basename(file))
  return (m && Date.parse(`${m[1]}:${m[2]}:${m[3]}.${m[4]}`)) || writtenAt(file)
}

/** The DB is the data. server.json and settings.json are written on every boot, so a stray start would fake "data". */
const hasDb = (dir: string) => existsSync(join(dir, 'server.db'))
/** A damaged DB that was moved aside is still this folder's data. */
const hasData = (dir: string) => hasDb(dir) || damagedDbs(dir).length > 0
const lastDamage = (dir: string) => Math.max(0, ...damagedDbs(dir).map((n) => madeAt(join(dir, n))))
const lastCopy = (dir: string) => Math.max(0, ...dbCopies(dir).map((n) => madeAt(join(dir, 'backups', n))))
/** The latest time this folder is known to have held a database. */
const lastLived = (dir: string) => Math.max(writtenAt(join(dir, 'server.db')), writtenAt(join(dir, 'server.db-wal')), lastDamage(dir), lastCopy(dir))
/** There is something to open here: a database, a damaged one that was moved aside, or a copy to restore. */
export const holdsData = (dir: string): boolean => hasData(dir) || dbCopies(dir).length > 0

/** Says which folder is used in place of the one in the home folder. Beside the data folders, so it outlives each of them; protected like them (secretPaths.ts). Written by the server only (packages/server/src/datafolder.ts). */
export const FOLDER_FILE = '.boathouse-folder.json'
export interface FolderChoice {
  /** The folder in use. Unset: the one in the home folder. */
  root?: string
  /** What the next start opens instead. `seq`: the newest stream position clients may hold from the data in use when it was asked for. `told`: what plugins have the other data know (`handOver`), by plugin id. */
  next?: { root: string; seq: number; told?: Record<string, unknown> }
  /** `next` is being opened. Still set at a start: the last one ended before its server was up. */
  trying?: boolean
  /** Folders used before, the last one first. */
  before?: string[]
  /** The last folder that could not be opened, and why, until the owner has read it. */
  failed?: { root: string; why: string; at: number }
}
const isPath = (x: unknown): x is string => typeof x === 'string' && isAbsolute(x)
/** Empty when there is no file, or none that can be read: then the folder in the home folder is used. */
export function readFolderChoice(home = homedir()): FolderChoice {
  let c: Partial<FolderChoice> | null
  try { c = JSON.parse(readFileSync(join(home, FOLDER_FILE), 'utf8')) as Partial<FolderChoice> | null } catch { return {} }
  if (!c || typeof c !== 'object') return {}
  return {
    ...(isPath(c.root) && { root: c.root }),
    ...(isPath(c.next?.root) && { next: { root: c.next.root, seq: Number(c.next.seq) || 0, ...(c.next.told && typeof c.next.told === 'object' && { told: c.next.told }) }, ...(c.trying === true && { trying: true }) }),
    ...(Array.isArray(c.before) && { before: c.before.filter(isPath) }),
    ...(isPath(c.failed?.root) && { failed: { root: c.failed.root, why: String(c.failed.why), at: Number(c.failed.at) || 0 } }),
  }
}
/** Every folder this computer has had as its data folder besides the home folder's own, or is about to: each holds a full set of sign-ins, so what is kept out of the data folder is kept out of these too. */
export const chosenRoots = (home = homedir()): string[] => { const c = readFolderChoice(home); return [...new Set([c.root, c.next?.root, ...(c.before ?? []), c.failed?.root])].filter((d): d is string => !!d && !isHomeFolder(d, home)) }
/** One of the two folders in the home folder. Only these can be stood in for: a path the owner set to any other folder is used as it is. */
export const isHomeFolder = (root: string, home = homedir()): boolean => [DATA_DIR, LEGACY_DATA_DIR].some((d) => resolve(root) === join(home, d))
/** The name a data folder goes by when that must not change with the folder in use (a background service): the one in the home folder for the one used in its place, else the folder itself. */
export const lastingRoot = (root: string, home = homedir()): string => (resolve(root) === readFolderChoice(home).root ? homeDataRoot({}, home) : root)

/** Written into the new dir by the owner's (future) migration; until it exists the legacy dir stays the data root. */
export const MIGRATED_MARKER = '.migrated-from-grokbot-clone'
const migrated = (home: string) => existsSync(join(home, DATA_DIR, MIGRATED_MARKER))

/**
 * The data folder: `homeDataRoot`, or the folder chosen in its place (FOLDER_FILE) while that one has data. An explicit path to a folder in the home folder counts as that folder, wherever its data is
 * now: the app, its daemon and the background service pass the path on. Any other explicit path is used as it is.
 */
export function resolveDataRoot(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const root = homeDataRoot(env, home)
  const chosen = isHomeFolder(root, home) ? readFolderChoice(home).root : undefined
  return chosen && holdsData(chosen) ? chosen : root
}

/**
 * Explicit TABS_DATA_ROOT, else its older names BOATHOUSE_DATA_ROOT and GROKBOT_DATA_ROOT, else ~/.boathouse.
 * A legacy ~/.grokbot-clone with a DB wins until ~/.boathouse has the migration marker, whatever else ~/.boathouse holds
 * (a stray boot without TABS_DATA_ROOT creates files there and must not hide the owner's chats). Nothing is moved here.
 * With its DB gone, what is left there (a damaged file, copies) wins only if ~/.boathouse has held no database since: after a move by hand it is a leftover.
 */
export function homeDataRoot(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const explicit = env.TABS_DATA_ROOT || env.BOATHOUSE_DATA_ROOT || env.GROKBOT_DATA_ROOT
  if (explicit) return explicit
  const next = join(home, DATA_DIR), prev = join(home, LEGACY_DATA_DIR)
  if (migrated(home)) return next
  if (hasDb(prev)) return prev
  // Copies count only while the new folder has no DB: a DB moved by hand keeps its date, which can be older than its last copy.
  return Math.max(lastDamage(prev), hasDb(next) ? 0 : lastCopy(prev)) > lastLived(next) ? prev : next
}

/** Short stable id of a data root (hash of the path, not secret). The server serves it on /health so the desktop can tell its own server from a stray one on the same port. */
export const dataRootId = (root: string): string => createHash('sha256').update(resolve(root)).digest('hex').slice(0, 12)

/** One loud line when both folders hold a DB, the legacy one is used and no marker says which won: new data may be splitting. Null otherwise. */
export function dataRootWarning(env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  if (env.TABS_DATA_ROOT || env.BOATHOUSE_DATA_ROOT || env.GROKBOT_DATA_ROOT) return null
  const next = join(home, DATA_DIR)
  const prev = join(home, LEGACY_DATA_DIR)
  if (!hasData(prev) || !hasData(next) || resolveDataRoot(env, home) !== prev) return null
  return `DATA ROOT WARNING: both ${prev} and ${next} hold data; using ${prev}. Merge or remove ${next}, then create ${join(next, MIGRATED_MARKER)} to switch.`
}

/** True when `cwd` is inside the signed app bundle (`resources` or any `*.app/Contents`): a relative write there breaks the codesign seal. */
export function inAppBundle(cwd: string, resources = process.env.TABS_RESOURCES): boolean {
  const c = resolve(cwd)
  const r = resources ? resolve(resources) : undefined
  return (!!r && (c === r || c.startsWith(r + sep))) || /\.app\/Contents(\/|$)/.test(c)
}

/** Boot guard for the server and daemon: when started inside the bundle, move to the data root and stop Python writing .pyc. Returns the one log line, or null. */
export function leaveAppBundle(root: string, env: NodeJS.ProcessEnv = process.env, cwd = process.cwd(), chdir: (d: string) => void = (d) => process.chdir(d)): string | null {
  if (!inAppBundle(cwd, env.TABS_RESOURCES)) return null
  mkdirSync(root, { recursive: true, mode: 0o700 })
  chdir(root)
  env.PYTHONDONTWRITEBYTECODE ??= '1'
  return `cwd ${cwd} is inside the app bundle; moved to ${root}`
}
