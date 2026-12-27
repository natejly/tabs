import { parentPort, workerData } from 'node:worker_threads'
import { runInspect } from './inspectjob.js'

const d = workerData as { job: Record<string, unknown>; bytes: Uint8Array }
parentPort!.postMessage({ ok: await runInspect(d.job, Buffer.from(d.bytes)) }) // it answers with a value or an error, never throws
