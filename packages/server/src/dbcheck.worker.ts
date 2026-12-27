import { parentPort, workerData } from 'node:worker_threads'
import { checkDb } from './dbcheck.js'

try { parentPort!.postMessage({ ok: checkDb((workerData as { file: string }).file) }) } catch (e) {
  const { code, message } = e as Error & { code?: string }
  parentPort!.postMessage(/^SQLITE_(CORRUPT|NOTADB)/.test(code ?? '') ? { ok: message } : { err: { code: 'corrupt', message } })
}
