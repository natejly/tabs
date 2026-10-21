// Worker bootstrap: the server runs under tsx, so a worker has to load tsx itself before it can import .ts.
import { register } from 'tsx/esm/api'
import { workerData } from 'node:worker_threads'
register()
await import(workerData.entry)
