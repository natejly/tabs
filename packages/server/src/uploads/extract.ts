import { log } from '../log.js';
import type { UploadKind } from '@boathouse/protocol'
import { basename } from 'node:path'
import { Worker } from 'node:worker_threads'
import { EXTRACT_TIMEOUT_MS, FULL_TEXT_CHARS, ON_DEMAND_TIMEOUT_MS } from './limits.js'
import { ExtractError } from './errors.js'
import type { Extracted, Grid, PdfRead, Slide } from './parse.js'

export { ExtractError, type Extracted, type Grid, type Slide }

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
export async function runWorker<T>(file: string | URL, data: unknown, ms = EXTRACT_TIMEOUT_MS, signal?: AbortSignal): Promise<T> {
  const stopped = () => new ExtractError('timeout', 'Stopped')
  // Each worker boots tsx + a parser (seconds under load): a burst of uploads must queue, not all start at once and
  // burn their timeout on startup. The timeout clock starts only when the slot is ours.
  // The wait is bounded too: a slot frees within BOOT_MS + ms, so past QUEUE_MS something is wedged and the caller gets a clean error, not a hung request.
  const until = Date.now() + QUEUE_MS
  while (running >= MAX_WORKERS) {
    if (signal?.aborted) throw stopped()
    const left = until - Date.now()
    if (left <= 0) throw new ExtractError('timeout', 'Too many files are being read right now; try again in a moment')
    let wake!: () => void
    const p = new Promise<void>((r) => (wake = r))
    waiting.push(wake)
    let t: ReturnType<typeof setTimeout> | undefined
    signal?.addEventListener('abort', wake, { once: true })
    await Promise.race([p, new Promise<void>((r) => (t = setTimeout(r, left)))])
    clearTimeout(t)
    signal?.removeEventListener('abort', wake)
    const i = waiting.indexOf(wake)
    if (i >= 0) waiting.splice(i, 1)
  }
  if (signal?.aborted) throw stopped()
  running++
  try { return await spawnWorker<T>(file, data, ms, signal) } finally { running--; waiting.shift()?.() }
}
const MAX_WORKERS = 2
let running = 0
const waiting: (() => void)[] = []

function spawnWorker<T>(file: string | URL, data: unknown, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const w = new Worker(file, { workerData: data, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 512 } })
    // A Stop frees the slot now: terminate (the exit handler's reject is then a no-op) instead of holding it until the timeout.
    const stop = () => (clearTimeout(timer), w.terminate(), reject(new ExtractError('timeout', 'Stopped')))
    signal?.addEventListener('abort', stop, { once: true })
    w.once('exit', () => signal?.removeEventListener('abort', stop))
    const fail = () => (w.terminate(), reject(new ExtractError('timeout', 'Reading that file took too long')))
    // Booting tsx and the parsers is not the file's fault: a boot.mjs worker gets BOOT_MS to say `booted`, then `ms` for the work itself.
    let timer = setTimeout(fail, file === BOOT ? BOOT_MS : ms)
    const done = (f: () => void) => (clearTimeout(timer), f())
    w.on('message', (m: { booted?: boolean; ok?: T; err?: { code: ExtractError['code']; message: string } }) => {
      if (m.booted) return void (clearTimeout(timer), (timer = setTimeout(fail, ms)))
      done(() => (m.err ? reject(new ExtractError(m.err.code, m.err.message)) : resolve(m.ok as T)))
    })
    w.once('error', (e) => done(() => (e as { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY' ? reject(new ExtractError('limit', 'That file is too big to read as text')) : (log.error('extract', `[extract] worker failed: ${e.message}`), reject(new ExtractError('corrupt', "Couldn't read that file")))))
    w.once('exit', (c) => done(() => reject(new ExtractError('corrupt', c ? "Couldn't read that file" : 'Worker exited without a result'))))
  })
}
const BOOT_MS = 60_000
const QUEUE_MS = 150_000

/** Text out of the original bytes. csv/text/image never need the worker. For a PDF, `opts.from`..`to` reads only those pages (up to `budget` chars) and returns them in `pageTexts`; `signal` kills the worker. */
export async function extract(kind: UploadKind, bytes: Buffer, max?: number, opts: PdfRead & { signal?: AbortSignal } = {}): Promise<Extracted> {
  if (kind === 'csv' || kind === 'text' || kind === 'image') return (await import('./parse.js')).extractNow(kind, bytes, max)
  const { signal, ...pdf } = opts
  return runWorker<Extracted>(BOOT, { entry: ENTRY, op: 'extract', kind, bytes: new Uint8Array(bytes), max, pdf: kind === 'pdf' && (pdf.from || pdf.budget) ? pdf : undefined }, undefined, signal)
}

/** Values-only grid of one sheet (first sheet when `sheet` is missing or unknown). */
export const grid = (kind: UploadKind, bytes: Buffer, sheet?: string): Promise<Grid> =>
  runWorker<Grid>(BOOT, { entry: ENTRY, op: 'grid', kind, bytes: new Uint8Array(bytes), sheet })

/** Structured pptx read for the slide viewer. */
export const slides = (bytes: Buffer): Promise<{ slides: Slide[]; total: number; warnings: string[] }> =>
  runWorker(BOOT, { entry: ENTRY, op: 'slides', kind: 'pptx', bytes: new Uint8Array(bytes) })

/** Sanitized HTML of a docx for the document viewer. */
export const docxView = (bytes: Buffer): Promise<{ html: string; truncated: boolean; warnings: string[] }> =>
  runWorker(BOOT, { entry: ENTRY, op: 'html', kind: 'docx', bytes: new Uint8Array(bytes) })

/**
 * The WHOLE text of a stored original (no 1 MB preview cap, no 100 MB read gate), read from disk inside the worker. Used on demand
 * by attachment_read; bounded like every extraction (2 workers machine-wide, 512 MB heap, ON_DEMAND_TIMEOUT_MS).
 */
export const extractFile = (kind: UploadKind, path: string): Promise<Extracted> =>
  runWorker<Extracted>(BOOT, { entry: ENTRY, op: 'extract', kind, path, max: FULL_TEXT_CHARS }, ON_DEMAND_TIMEOUT_MS)
/** `grid` for a file on disk. */
export const gridFile = (kind: UploadKind, path: string, sheet?: string): Promise<Grid> =>
  runWorker<Grid>(BOOT, { entry: ENTRY, op: 'grid', kind, path, sheet }, ON_DEMAND_TIMEOUT_MS)

/**
 * A worker file of a plugin's own, run with the same queue, heap cap and timeout as extraction, so a hostile file can only stall that thread. `entry` is the plugin's `<name>.worker.ts` (it posts `{ok}` like
 * extract.worker.ts); the packaged app has it bundled as `<name>.worker.mjs` beside the server, so a new one also needs a line in scripts/stage-server.mjs.
 */
export const pluginWorker = <T>(entry: string, data: Record<string, unknown>, ms = 20_000): Promise<T> => runWorker<T>(...own(entry, data), ms)
/** `pluginWorker` outside the queue: it neither waits for files being read nor holds them up. Only for a job of the server's own that never runs twice at once. */
export const soloWorker = <T>(entry: string, data: Record<string, unknown>, ms: number): Promise<T> => spawnWorker<T>(...own(entry, data), ms)
const own = (entry: string, data: Record<string, unknown>): [URL, unknown] => (bundled ? [new URL(`./${basename(entry, '.ts')}.mjs`, import.meta.url), data] : [BOOT, { ...data, entry }])
