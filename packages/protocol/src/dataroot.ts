import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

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
