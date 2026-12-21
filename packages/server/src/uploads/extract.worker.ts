import fs from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import { docxHtml, type PdfRead, ExtractError, extractNow, grid, slidesOf } from './parse.js'

// `bytes` (small files, copied in) or `path` (read here, so a file over EXTRACT_READ_MAX never crosses the thread boundary twice).
const d = workerData as { op: 'extract' | 'grid' | 'slides' | 'html' | 'inspect'; kind: Parameters<typeof grid>[0]; bytes?: Uint8Array; path?: string; sheet?: string; max?: number; pdf?: PdfRead; /** op `inspect`: the files plugin's inspectors (archive, entry, sqlite, epub), run here so a hostile file can only stall this thread. */ job?: Record<string, unknown> }
try {
  if (d.op === 'inspect') {
    const { runInspect } = await import('../plugins/files/inspectjob.js')
    parentPort!.postMessage({ ok: await runInspect(d.job!, Buffer.from(d.bytes!)) })
  } else {
    const b = d.bytes ? Buffer.from(d.bytes) : fs.readFileSync(d.path!)
    const result = d.op === 'grid' ? grid(d.kind, b, d.sheet) : d.op === 'slides' ? slidesOf(b) : d.op === 'html' ? await docxHtml(b) : await extractNow(d.kind, b, d.max, d.pdf)
    parentPort!.postMessage({ ok: result })
  }
} catch (e) {
  parentPort!.postMessage({ err: { code: e instanceof ExtractError ? e.code : 'corrupt', message: (e as Error).message } })
}
