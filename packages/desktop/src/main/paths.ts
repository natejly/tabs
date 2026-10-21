import electron, { type UtilityProcess } from 'electron' // default import: named `app` doesn't exist outside Electron, which would break unit tests
import { createWriteStream, mkdirSync } from 'node:fs'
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

/** Dev/unpackaged only: node + tsx from source. The packaged app uses forkPackaged() instead (no RunAsNode fuse needed). */
export function launchSpec(name: 'server' | 'daemon'): { cmd: string; args: string[]; cwd: string } {
  return { cmd: 'node', args: ['--import', 'tsx', 'src/main.ts'], cwd: packageDir(name) }
}

/**
 * Packaged: the bundle in Resources runs as an Electron utilityProcess (Node environment, child of this app, killed when it quits).
 * BOATHOUSE_RESOURCES tells the server where docs/ and bin/ live. Output goes to logs/<name>.log.
 */
export function forkPackaged(name: 'server' | 'daemon', args: string[], env: Record<string, string>): UtilityProcess {
  env = { ...env }
  delete env.GROKBOT_FAKE_PROVIDER // test-harness switches never reach a packaged build
  delete env.GROKBOT_NO_DAEMON
  const child = electron.utilityProcess.fork(join(process.resourcesPath, name, `${name}.mjs`), args, {
    cwd: process.resourcesPath,
    env: { ...env, BOATHOUSE_RESOURCES: process.resourcesPath },
    stdio: 'pipe',
    serviceName: `boathouse-${name}`,
  })
  const log = createWriteStream(join(logsDir(), `${name}.log`), { flags: 'a', mode: 0o600 })
  child.stdout?.pipe(log, { end: false })
  child.stderr?.pipe(log, { end: false })
  child.once('exit', () => log.end())
  return child
}
