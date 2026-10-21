import fs from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import { ExtractError, extractNow, grid } from './parse.js'

// `bytes` (small files, copied in) or `path` (read here, so a file over EXTRACT_READ_MAX never crosses the thread boundary twice).
const d = workerData as { op: 'extract' | 'grid'; kind: Parameters<typeof grid>[0]; bytes?: Uint8Array; path?: string; sheet?: string; max?: number }
try {
  const b = d.bytes ? Buffer.from(d.bytes) : fs.readFileSync(d.path!)
  const result = d.op === 'grid' ? grid(d.kind, b, d.sheet) : await extractNow(d.kind, b, d.max)
  parentPort!.postMessage({ ok: result })
} catch (e) {
  parentPort!.postMessage({ err: { code: e instanceof ExtractError ? e.code : 'corrupt', message: (e as Error).message } })
}
