import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** LibreOffice on this machine, if any: PATH first, then the macOS app bundle. Looked up once. */
let found: string | null | undefined
export function findSoffice(env: NodeJS.ProcessEnv = process.env, extra: string[] = ['/Applications/LibreOffice.app/Contents/MacOS/soffice']): string | null {
  const look = () => {
    for (const dir of (env.PATH ?? '').split(path.delimiter)) for (const n of ['soffice', 'libreoffice']) {
      const f = path.join(dir, n)
      try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f } catch { /* next */ }
    }
    return extra.find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return true } catch { return false } }) ?? null
  }
  if (env === process.env && extra.length === 1) return (found ??= look())
  return look()
}
export const resetSofficeLookup = (): void => { found = undefined }

export const PDF_INPUT_MAX = 50 * 1_048_576, PDF_TIMEOUT_MS = 60_000, PDF_CACHE_MAX = 300 * 1_048_576

/** Runs `soffice` with these args in `cwd` under a scrubbed environment; resolves when it exits, rejects on timeout (SIGKILL). */
export type Runner = (bin: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<void>
export const run: Runner = (bin, args, o) => new Promise((resolve, reject) => {
  const p = execFile(bin, args, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1 << 20 }, (err) => (err ? reject(new Error(err.killed ? 'Converting that file took too long' : "LibreOffice couldn't convert that file")) : resolve()))
  p.stdin?.end()
})

export class NoSoffice extends Error { constructor() { super('LibreOffice is not installed on this machine'); this.name = 'NoSoffice' } }
export class TooBig extends Error { constructor() { super('That file is too big to convert'); this.name = 'TooBig' } }

/**
 * Office file -> PDF with LibreOffice headless. Each run has its own temp dir (input copy, output, private profile) that is always removed;
 * the environment carries no secrets; one conversion at a time; results are cached by blob id (LRU by mtime, capped).
 */
export function createPdfConverter(o: { dir: string; soffice: () => string | null; runner?: Runner; cap?: number; timeoutMs?: number }) {
  const runner = o.runner ?? run
  let tail: Promise<unknown> = Promise.resolve()
  const cached = (id: string) => path.join(o.dir, `${id}.pdf`)
  const trim = () => {
    let list: { f: string; size: number; at: number }[] = []
    try { list = fs.readdirSync(o.dir).filter((n) => n.endsWith('.pdf')).map((n) => { const f = path.join(o.dir, n), st = fs.statSync(f); return { f, size: st.size, at: st.mtimeMs } }) } catch { return }
    let total = list.reduce((n, x) => n + x.size, 0)
    for (const x of list.sort((a, b) => a.at - b.at)) { if (total <= (o.cap ?? PDF_CACHE_MAX)) break; fs.rmSync(x.f, { force: true }); total -= x.size }
  }
  return {
    async convert(blobId: string, name: string, bytes: Buffer): Promise<Buffer> {
      const hit = cached(blobId)
      try { const b = fs.readFileSync(hit); const now = new Date(); fs.utimesSync(hit, now, now); return b } catch { /* convert */ }
      const bin = o.soffice()
      if (!bin) throw new NoSoffice()
      if (bytes.length > PDF_INPUT_MAX) throw new TooBig()
      const job = tail.then(async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-office-'))
        try {
          const ext = /\.(docx|xlsx|pptx|xls)$/i.exec(name)?.[0].toLowerCase() ?? '.docx'
          const input = path.join(tmp, `in${ext}`), out = path.join(tmp, 'out')
          fs.mkdirSync(out, { mode: 0o700 })
          fs.writeFileSync(input, bytes, { mode: 0o600 })
          const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmp, LANG: 'C.UTF-8' }
          await runner(bin, [`-env:UserInstallation=file://${path.join(tmp, 'profile')}`, '--headless', '--norestore', '--nolockcheck', '--convert-to', 'pdf', '--outdir', out, input], { cwd: tmp, env, timeoutMs: o.timeoutMs ?? PDF_TIMEOUT_MS })
          const pdf = fs.readFileSync(path.join(out, `in.pdf`))
          fs.mkdirSync(o.dir, { recursive: true, mode: 0o700 })
          const t = `${hit}.${process.pid}.tmp`
          fs.writeFileSync(t, pdf); fs.renameSync(t, hit)
          trim()
          return pdf
        } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
      })
      tail = job.catch(() => {})
      return job
    },
  }
}
