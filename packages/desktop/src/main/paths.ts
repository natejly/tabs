import { holdsData, isHomeFolder, lastingRoot, readFolderChoice, resolveDataRoot } from '@tabs/protocol/dataroot'
import electron, { type UtilityProcess } from 'electron' // default import: named `app` doesn't exist outside Electron, which would break unit tests
import { closeSync, createWriteStream, mkdirSync, openSync, type WriteStream } from 'node:fs'
import { redactLines, rotateLog } from './logic'
import { join, resolve } from 'node:path'

/** Data root (never ~/.grokbot). Created 0700. An existing ~/.grokbot-clone is kept until ~/.boathouse has data. */
export function dataRoot(): string {
  const root = resolveDataRoot()
  mkdirSync(root, { recursive: true, mode: 0o700 })
  return root
}

export const dataFile = (name: string) => join(dataRoot(), name)

/** The folder a server started now is going to open: the one a switch asks for, else the data folder. */
export function startRoot(): string {
  const root = dataRoot(), { next, trying } = readFolderChoice()
  return next && !trying && isHomeFolder(lastingRoot(root)) && holdsData(next.root) ? next.root : root
}

export function logsDir(root = dataRoot()): string {
  const d = join(root, 'logs')
  mkdirSync(d, { recursive: true, mode: 0o700 })
  return d
}

/**
 * The log of a server that is going to open `opens`: in that folder, or in the first earlier one that can be written to. A server that cannot write to its folder opens the earlier data instead,
 * so what comes before it must not fail on that folder either. Throws when none of them will do, as for a data folder nothing was chosen in place of.
 */
export function serverLog(opens = startRoot()): string {
  const root = dataRoot(), own = lastingRoot(root)
  const earlier = isHomeFolder(own) ? [root, ...(readFolderChoice().before ?? []).filter(holdsData), own] : []
  let first: unknown
  for (const d of new Set([opens, ...earlier])) {
    try {
      const file = join(logsDir(d), 'server.log')
      closeSync(openSync(file, 'a', 0o600))
      return file
    } catch (e) { first ??= e }
  }
  throw first
}

/** app path is packages/desktop in dev and in the built (unpackaged) app. */
export const repoRoot = () => resolve(electron.app.getAppPath(), '../..')
export const packageDir = (name: 'server' | 'daemon') => join(repoRoot(), 'packages', name)

/** Dev/unpackaged only: node + tsx from source. The packaged app uses forkPackaged() instead (no RunAsNode fuse needed). */
export function launchSpec(name: 'server' | 'daemon'): { cmd: string; args: string[]; cwd: string } {
  return { cmd: 'node', args: ['--import', 'tsx', 'src/main.ts'], cwd: packageDir(name) }
}

/** cwd and env for a packaged child. Never cwd = Resources: children inherit it, and a relative write there (Python's __pycache__) breaks the codesign seal. */
export function packagedFork(env: Record<string, string>, resources: string, root: string): { cwd: string; env: Record<string, string> } {
  return { cwd: root, env: { PYTHONDONTWRITEBYTECODE: '1', ...env, TABS_RESOURCES: resources } }
}

/**
 * Packaged: the bundle in Resources runs as an Electron utilityProcess (Node environment, child of this app, killed when it quits).
 * TABS_RESOURCES tells the server where docs/ and bin/ live. Output goes to <name>.log in `logs`.
 */
export function forkPackaged(name: 'server' | 'daemon', args: string[], env: Record<string, string>, logs = logsDir()): UtilityProcess {
  env = { ...env }
  delete env.TABS_FAKE_PROVIDER // test-harness switches never reach a packaged build
  delete env.TABS_NO_DAEMON
  const spec = packagedFork(env, process.resourcesPath, dataRoot())
  const child = electron.utilityProcess.fork(join(process.resourcesPath, name, `${name}.mjs`), args, {
    ...spec,
    stdio: 'pipe',
    serviceName: `boathouse-${name}`,
  })
  rotateLog(join(logs, `${name}.log`))
  const log = createWriteStream(join(logs, `${name}.log`), { flags: 'a', mode: 0o600 })
  pipeToLog(child, log)
  return child
}

/** stdout+stderr of a child -> `log`, redacted line by line (one buffer per stream). Closes `log` shortly after exit so the last chunks land. */
export function pipeToLog(child: { stdout?: NodeJS.ReadableStream | null; stderr?: NodeJS.ReadableStream | null; once(ev: 'exit', f: () => void): unknown }, log: WriteStream): void {
  const outs = [child.stdout, child.stderr].map((s) => s?.pipe(redactLines()))
  outs.forEach((t) => t?.pipe(log, { end: false }))
  // A full disk errors `log` (unhandled = uncaughtException). pipe() unpipes on that, so drain the transforms or the child stalls on a full pipe.
  log.on('error', () => outs.forEach((t) => t?.resume()))
  child.once('exit', () => setTimeout(() => log.end(), 200))
}
