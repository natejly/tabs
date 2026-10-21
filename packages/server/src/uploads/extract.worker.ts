import { parentPort, workerData } from 'node:worker_threads'
import { ExtractError, extractNow, grid } from './parse.js'

const d = workerData as { op: 'extract' | 'grid'; kind: Parameters<typeof grid>[0]; bytes: Uint8Array; sheet?: string }
const b = Buffer.from(d.bytes)
try {
  const result = d.op === 'grid' ? grid(d.kind, b, d.sheet) : await extractNow(d.kind, b)
  parentPort!.postMessage({ ok: result })
} catch (e) {
  parentPort!.postMessage({ err: { code: e instanceof ExtractError ? e.code : 'corrupt', message: (e as Error).message } })
}
