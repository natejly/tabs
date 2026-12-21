import { parentPort, workerData } from 'node:worker_threads'
import { runInspect } from './inspectrun.js'

// The files plugin's own worker entry (started through uploads/extract.ts runEntry): hostile archives, databases and encrypted files can only stall this thread.
const d = workerData as { job: Record<string, unknown>; bytes: Uint8Array }
try {
  parentPort!.postMessage({ ok: await runInspect(d.job, Buffer.from(d.bytes)) })
} catch (e) {
  parentPort!.postMessage({ err: { code: 'corrupt', message: (e as Error).message } })
}
