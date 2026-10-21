import electron from 'electron' // default import: named `app` doesn't exist outside Electron, which would break unit tests
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** Data root (never ~/.grokbot). Created 0700. */
export function dataRoot(): string {
  const root = process.env.GROKBOT_DATA_ROOT || join(homedir(), '.grokbot-clone')
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return root
}

export const dataFile = (name: string) => join(dataRoot(), name)

export function logsDir(): string {
  const d = join(dataRoot(), 'logs')
  mkdirSync(d, { recursive: true, mode: 0o700 })
  return d
}

/** app path is packages/desktop in dev and in the built (unpackaged) app. */
export const repoRoot = () => resolve(electron.app.getAppPath(), '../..')
export const packageDir = (name: 'server' | 'daemon') => join(repoRoot(), 'packages', name)
