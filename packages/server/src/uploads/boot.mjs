// Worker bootstrap: the server runs under tsx, so a worker has to load tsx itself before it can import .ts.
import { register } from 'tsx/esm/api'
import { parentPort, workerData } from 'node:worker_threads'
register()
await import('./parse.ts') // the slow part of startup (mammoth, xlsx, pdf.js); runWorker's clock starts once this is loaded
parentPort.postMessage({ booted: true })
await import(workerData.entry)
