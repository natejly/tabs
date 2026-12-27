import { execFile, execFileSync } from 'node:child_process'
import JSZip from 'jszip'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { zipDirectory, zipReader } from './zipcrypt.js'

/**
 * Where LibreOffice may live besides PATH. The Electron app and the daemon on macOS usually start with a PATH that lacks Homebrew
 * (a GUI-launched process gets /usr/bin:/bin:...), so the app bundle (system and per-user) and both Homebrew prefixes are listed.
 *
 * macOS WITHOUT LibreOffice (investigated, deliberately not implemented):
 *  - `qlmanage -t` renders a first-page PNG thumbnail only, never a PDF of every page or slide.
 *  - `qlmanage -p` opens a Quick Look GUI window; there is no headless multi-page output.
 *  - There is no native headless Office -> PDF path. The only ones are scripting Keynote, Pages or Numbers (or Microsoft Office) through
 *    AppleScript/JXA, which launches a GUI app, can show consent prompts and touches the owner's documents: not done without explicit consent.
 *  So a Mac with no LibreOffice gets the approximate (pptx-preview / mammoth / grid) view plus the in-viewer "Install LibreOffice" hint.
 */
export const SOFFICE_PATHS = [
  '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  path.join(os.homedir(), 'Applications/LibreOffice.app/Contents/MacOS/soffice'),
  '/opt/homebrew/bin/soffice', // Homebrew, Apple silicon (the cask also links here)
  '/usr/local/bin/soffice', // Homebrew, Intel
]
/** LibreOffice on this machine, if any: PATH first, then the known install locations. Looked up once. */
let found: string | null | undefined
export function findSoffice(env: NodeJS.ProcessEnv = process.env, extra: string[] = SOFFICE_PATHS): string | null {
  const look = () => {
    for (const dir of (env.PATH ?? '').split(path.delimiter)) for (const n of ['soffice', 'libreoffice']) {
      const f = path.join(dir, n)
      try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f } catch { /* next */ }
    }
    return extra.find((f) => { try { fs.accessSync(f, fs.constants.X_OK); return true } catch { return false } }) ?? null
  }
  if (env === process.env && extra === SOFFICE_PATHS) return (found ??= look())
  return look()
}
/** Office and OpenDocument names LibreOffice can draw: the modern three plus the legacy and OpenDocument ones. */
export const OFFICE_NAME = /\.(docx?|xlsx?|pptx?|rtf|odt|ods|odp)$/i
let soTail: Promise<unknown> = Promise.resolve()
/** LibreOffice runs one at a time machine-wide (thumbnails and PDF conversions share the queue). */
export const soQueue = <T>(fn: () => Promise<T>): Promise<T> => { const r = soTail.then(fn, fn); soTail = r.catch(() => {}); return r }

/** First page or slide (or the top of the first sheet) of an Office file as a PNG, via `soffice --convert-to png`. Same sandbox as the PDF path. */
export async function officePng(bin: string, name: string, bytes: Buffer, runner: Runner = run, timeoutMs = PDF_TIMEOUT_MS): Promise<Buffer | undefined> {
  if (bytes.length > PDF_INPUT_MAX) return undefined
  return soQueue(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-officepng-'))
    try {
      const ext = /\.[a-z]+$/i.exec(name)?.[0].toLowerCase() ?? '.docx'
      const input = path.join(tmp, `in${ext}`), out = path.join(tmp, 'out')
      fs.mkdirSync(out, { mode: 0o700 })
      fs.writeFileSync(input, ext === '.docx' || ext === '.pptx' || ext === '.xlsx' ? await stripExternalRels(bytes) : bytes, { mode: 0o600 })
      const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: tmp, LANG: 'C.UTF-8' }
      await runner(bin, [`-env:UserInstallation=file://${path.join(tmp, 'profile')}`, '--headless', '--norestore', '--nolockcheck', '--convert-to', 'png', '--outdir', out, input], { cwd: tmp, env, timeoutMs })
      return fs.readFileSync(path.join(out, 'in.png'))
    } catch { return undefined } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  })
}

export const resetSofficeLookup = (): void => { found = undefined }

export const PDF_INPUT_MAX = 50 * 1_048_576, PDF_TIMEOUT_MS = 60_000, PDF_CACHE_MAX = 300 * 1_048_576

const RELS_MAX = 4 * 1_048_576
/** One `<Relationship .../>` element, attribute values may contain `>`. */
const REL = /<Relationship\b(?:[^>"']|"[^"]*"|'[^']*')*>(?:\s*<\/Relationship>)?/gi
const isExternal = (rel: string): boolean => /\bTargetMode\s*=\s*["']External["']/i.test(rel)
/** A Target that names a URI scheme or a network/UNC path, even if the part is not marked External (a hand-made file can lie). */
const remoteTarget = (rel: string): boolean => { const t = /\bTarget\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(rel); const v = (t?.[1] ?? t?.[2] ?? '').trim(); return /^[a-z][a-z0-9+.-]*:/i.test(v) || /^(\\\\|\/\/)/.test(v) }

/**
 * Pre-conversion hardening for OOXML (docx, pptx, xlsx): drops every external relationship (linked pictures, linked OLE objects and media,
 * attached templates, external frames and workbook links, hyperlinks: the PDF does not follow links) from the package's `.rels` parts, so
 * LibreOffice has no remote URL or file path to fetch while it lays the document out. Returns the input untouched when it is not a zip
 * (legacy .doc/.ppt/.xls, OpenDocument is a zip but has no .rels and is left as is) or has nothing to strip.
 *
 * Guaranteed: no relationship in the package points outside it. NOT guaranteed: field codes in the body text (a Word INCLUDEPICTURE or
 * HYPERLINK field, an Excel WEBSERVICE() formula), OpenDocument `xlink:href`, and the binary formats can still name a URL. On Linux the
 * conversion therefore also runs without a network at all when `unshare -rn` works unprivileged (see netIsolation); elsewhere that gap stays open.
 */
export async function stripExternalRels(bytes: Buffer): Promise<Buffer> {
  if (bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) return bytes
  try {
    // Every .rels is read through the capped zip reader (its header size and the inflate are both limited), never JSZip's uncapped inflate; one past the cap leaves the file as it came.
    const reader = zipReader(bytes), edits = new Map<string, string>()
    for (const [name] of zipDirectory(bytes, 20_000).filter((e) => !e.dir && /\.rels$/i.test(e.name)).map((e) => [e.name] as const)) {
      const xml = reader.read(name, RELS_MAX)!.toString('utf8')
      const out = xml.replace(REL, (rel) => (isExternal(rel) || remoteTarget(rel) ? '' : rel))
      if (out !== xml) edits.set(name, out)
    }
    if (!edits.size) return bytes
    const zip = await JSZip.loadAsync(bytes)
    for (const [name, out] of edits) zip.file(name, out)
    return await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  } catch { return bytes }
}

let netIso: boolean | undefined
/** Linux only: can this process make an unprivileged user+network namespace (`unshare -rn`)? Probed once; any failure means no. */
export function netIsolation(): boolean {
  if (netIso !== undefined) return netIso
  if (process.platform !== 'linux') return (netIso = false)
  try { execFileSync('unshare', ['-rn', 'true'], { stdio: 'ignore', timeout: 5000 }); netIso = true } catch { netIso = false }
  return netIso
}

/** Runs `soffice` with these args in `cwd` under a scrubbed environment; resolves when it exits, rejects on timeout (SIGKILL). */
export type Runner = (bin: string, args: string[], o: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }) => Promise<void>
export const run: Runner = (bin, args, o) => new Promise((resolve, reject) => {
  // Where it works, the converter gets an empty network namespace (only a down loopback): nothing it opens can reach out. Silent fallback otherwise.
  const iso = netIsolation()
  const p = execFile(iso ? 'unshare' : bin, iso ? ['-rn', '--', bin, ...args] : args, { cwd: o.cwd, env: o.env, timeout: o.timeoutMs, killSignal: 'SIGKILL', maxBuffer: 1 << 20 }, (err) => (err ? reject(new Error(err.killed ? 'Converting that file took too long' : "LibreOffice couldn't convert that file")) : resolve()))
  p.stdin?.end()
})

export class NoSoffice extends Error { constructor() { super('LibreOffice is not installed on this machine'); this.name = 'NoSoffice' } }
export class TooBig extends Error { constructor() { super(`This file is over ${PDF_INPUT_MAX / 1_048_576} MB, too big to turn into a PDF here. Download it to open it.`); this.name = 'TooBig' } }

/**
 * Office file -> PDF with LibreOffice headless. Each run has its own temp dir (input copy, output, private profile) that is always removed;
 * the environment carries no secrets; one conversion at a time; results are cached by blob id (LRU by mtime, capped).
 */
export function createPdfConverter(o: { dir: string; soffice: () => string | null; runner?: Runner; cap?: number; timeoutMs?: number }) {
  const runner = o.runner ?? run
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
      const job = soQueue(async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-office-'))
        try {
          const ext = /\.[a-z]+$/i.exec(name)?.[0].toLowerCase() ?? '.docx'
          const input = path.join(tmp, `in${ext}`), out = path.join(tmp, 'out')
          fs.mkdirSync(out, { mode: 0o700 })
          fs.writeFileSync(input, ext === '.docx' || ext === '.pptx' || ext === '.xlsx' ? await stripExternalRels(bytes) : bytes, { mode: 0o600 })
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
      return job
    },
  }
}
