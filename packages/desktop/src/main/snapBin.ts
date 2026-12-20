import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { createBinaryResolver } from './sck'
import type { SnapWindow } from './snapShotLogic'

const run = promisify(execFile)
const BIN = 'boathouse-snap'
const SWIFTC = '/usr/bin/swiftc' // fixed path: a PATH entry must not decide what compiles our helper

/** The SnapShots helper (native/snap): shipped in Resources/bin, else built on first use like the system-audio helper. */
const bins = () => createBinaryResolver({
  shipped: () => (app.isPackaged ? [join(process.resourcesPath ?? '', 'bin', BIN)] : [join(__dirname, '../../resources/native', BIN)]).find(existsSync),
  out: join(app.getPath('userData'), 'bin', BIN),
  src: join(__dirname, '../../native/snap/main.swift'),
  exists: existsSync,
  hasSwiftc: async () => { try { await run(SWIFTC, ['--version'], { timeout: 10_000 }); return true } catch { return false } },
  compile: async (src, dest) => { await run(SWIFTC, ['-O', '-swift-version', '5', src, '-o', dest], { timeout: 120_000 }) },
  rename: renameSync,
  mkdir: (dir) => mkdirSync(dir, { recursive: true, mode: 0o700 }),
  missing: 'The SnapShots helper is not built. Install Xcode command line tools and try again.',
})
let resolver: ReturnType<typeof bins> | null = null

/** Runs the helper; resolves its stdout (and exit code), never throws for a non-zero exit. */
export async function snapHelper(args: string[], timeout = 5000): Promise<{ stdout: string; code: number }> {
  const bin = await (resolver ??= bins()).resolve()
  try { return { stdout: (await run(bin, args, { timeout, maxBuffer: 4 * 1024 * 1024 })).stdout, code: 0 } } catch (e) {
    const x = e as { stdout?: string; code?: unknown }
    return { stdout: x.stdout ?? '', code: typeof x.code === 'number' ? x.code : 1 }
  }
}

export async function listWindows(): Promise<SnapWindow[]> {
  const r = await snapHelper(['windows'])
  try { const v = JSON.parse(r.stdout) as unknown; return Array.isArray(v) ? (v as SnapWindow[]) : [] } catch { return [] }
}
