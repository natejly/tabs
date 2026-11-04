import { cpSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * Where the owner loads the unpacked extension from: always a stable copy outside the app and repo, refreshed on every launch.
 * Chrome keeps pointing at the path, and app updates (bundle swap) and rebuild worktrees (deleted) would otherwise move it.
 */
export function extensionFolder(): string {
  const src = app.isPackaged ? join(process.resourcesPath, 'browser-extension') : join(__dirname, '../../../../clients/browser-extension')
  // Isolated runs (tests, QA) set a data root and must not overwrite the owner's extension.
  const dest = process.env.BOATHOUSE_DATA_ROOT ? join(process.env.BOATHOUSE_DATA_ROOT, 'Boathouse-extension') : join(homedir(), 'Boathouse-extension')
  cpSync(src, dest, { recursive: true, force: true })
  return dest
}
