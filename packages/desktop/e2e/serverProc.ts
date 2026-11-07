import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const guard = join(dirname(fileURLToPath(import.meta.url)), 'dieWithParent.mjs')

/** The throwaway e2e server. It exits by itself within ~1 s of the process that spawned it dying, however that process died. */
export function spawnServer(serverDir: string, env: Record<string, string>, opts: SpawnOptions = {}): ChildProcess {
  return spawn('node', ['--import', guard, '--import', 'tsx', 'src/main.ts'], { cwd: serverDir, stdio: 'ignore', ...opts, env: { ...process.env, ...env } })
}
