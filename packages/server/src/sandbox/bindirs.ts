import { delimiter, join } from 'node:path'
import { homedir } from 'node:os'

/**
 * Dirs searched after PATH. A Finder-launched app has a minimal PATH without Homebrew, OrbStack or Docker Desktop's bin.
 * BOATHOUSE_BIN_DIRS (path-delimited, empty = none) replaces them; tests use it to simulate "not installed".
 * Lives in sandbox/ (core) so the sandbox runtime does not import the computer plugin; plugins/computer/backend.ts re-exports it.
 */
export const binDirs = (): string[] => process.env.BOATHOUSE_BIN_DIRS !== undefined
  ? process.env.BOATHOUSE_BIN_DIRS.split(delimiter).filter(Boolean)
  : ['/opt/homebrew/bin', '/usr/local/bin', join(homedir(), '.orbstack/bin'), '/Applications/Docker.app/Contents/Resources/bin']
