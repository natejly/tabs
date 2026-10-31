import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve, sep } from 'node:path'

export const DATA_DIR = '.boathouse'
/** Previous data directory. Used when it already has data and the new directory does not. */
export const LEGACY_DATA_DIR = '.grokbot-clone'

const hasData = (dir: string) => existsSync(join(dir, 'server.db')) || existsSync(join(dir, 'server.json')) || existsSync(join(dir, 'settings.json'))

/**
 * Explicit BOATHOUSE_DATA_ROOT, else GROKBOT_DATA_ROOT, else ~/.boathouse.
 * An existing ~/.grokbot-clone is kept until ~/.boathouse itself has data, so a rename does not start empty.
 */
export function resolveDataRoot(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  const explicit = env.BOATHOUSE_DATA_ROOT || env.GROKBOT_DATA_ROOT
  if (explicit) return explicit
  const next = join(home, DATA_DIR)
  const prev = join(home, LEGACY_DATA_DIR)
  if (hasData(prev) && !hasData(next)) return prev
  return next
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
