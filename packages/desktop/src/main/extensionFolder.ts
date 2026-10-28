import { cpSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'

/**
 * Where the owner loads the unpacked extension from. Dev: the repo folder. Packaged: a copy outside the app bundle
 * (~/Boathouse-extension), because Chrome keeps pointing at the path and an app update would swap the bundle under it.
 */
export function extensionFolder(): string {
  if (!app.isPackaged) return join(__dirname, '../../../../clients/browser-extension')
  const dest = join(homedir(), 'Boathouse-extension')
  cpSync(join(process.resourcesPath, 'browser-extension'), dest, { recursive: true, force: true })
  return dest
}
