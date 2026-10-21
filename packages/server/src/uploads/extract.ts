import type { UploadKind } from '@grokbot/protocol'
import { Worker } from 'node:worker_threads'
import { EXTRACT_TIMEOUT_MS } from './limits.js'
import { ExtractError, type Extracted, type Grid } from './parse.js'

export { ExtractError, type Extracted, type Grid }

// Bundled (packaged app): extract.worker.mjs sits next to the server bundle and needs no tsx. Source: boot.mjs registers tsx first.
const bundled = !import.meta.url.endsWith('.ts')
const BOOT = new URL(bundled ? './extract.worker.mjs' : './boot.mjs', import.meta.url)
const ENTRY = bundled ? undefined : new URL('./extract.worker.ts', import.meta.url).href

/**
 * Run a worker file with `data`; resolves with its `{ok}` message. A hostile file can't block the event loop (own thread),
 * eat the heap (512 MB cap) or run forever (`ms`). The server only runs under tsx, and a worker doesn't inherit its loader, so
 * boot.mjs registers tsx before importing the .ts entry (`--import tsx` in execArgv does not reach the entry file on Node 20).
 * ponytail: spawn per call; a size-1 pool if startup cost ever shows.
 */
export function runWorker<T>(file: string | URL, data: unknown, ms = EXTRACT_TIMEOUT_MS): Promise<T> {
  return new Promise((resolve, reject) => {
    const w = new Worker(file, { workerData: data, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 512 } })
    const timer = setTimeout(() => (w.terminate(), reject(new ExtractError('timeout', 'Reading that file took too long'))), ms)
    const done = (f: () => void) => (clearTimeout(timer), f())
    w.once('message', (m: { ok?: T; err?: { code: ExtractError['code']; message: string } }) =>
      done(() => (m.err ? reject(new ExtractError(m.err.code, m.err.message)) : resolve(m.ok as T))))
    w.once('error', (e) => done(() => (console.error(`[extract] worker failed: ${e.message}`), reject(new ExtractError('corrupt', "Couldn't read that file")))))
    w.once('exit', (c) => done(() => reject(new ExtractError('corrupt', c ? "Couldn't read that file" : 'Worker exited without a result'))))
  })
}

/** Text out of the original bytes. csv/text/image never need the worker. */
export async function extract(kind: UploadKind, bytes: Buffer): Promise<Extracted> {
  if (kind === 'csv' || kind === 'text' || kind === 'image') return (await import('./parse.js')).extractNow(kind, bytes)
  return runWorker<Extracted>(BOOT, { entry: ENTRY, op: 'extract', kind, bytes: new Uint8Array(bytes) })
}

/** Values-only grid of one sheet (first sheet when `sheet` is missing or unknown). */
export const grid = (kind: UploadKind, bytes: Buffer, sheet?: string): Promise<Grid> =>
  runWorker<Grid>(BOOT, { entry: ENTRY, op: 'grid', kind, bytes: new Uint8Array(bytes), sheet })
