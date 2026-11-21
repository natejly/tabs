import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export interface DownloadOpts {
  url: string
  dest: string
  /** Hex SHA-256 the finished file must have. Without it the file is kept unchecked. */
  sha256?: string
  fetch?: typeof fetch
  /** Give up when no response headers arrive in `connectMs` (default 30 s) or no chunk arrives for `idleMs` (default 60 s). */
  connectMs?: number
  idleMs?: number
  /** Called per chunk with bytes so far and the Content-Length (null when unknown). */
  onProgress?: (received: number, total: number | null) => void
}

/** Stream a URL to `dest` through `dest.part`: hash while writing, rename only when the hash matches, delete the part on any failure. */
export async function downloadFile(o: DownloadOpts): Promise<void> {
  const part = `${o.dest}.part`
  fs.mkdirSync(path.dirname(o.dest), { recursive: true })
  const ac = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let src: Readable | undefined
  const arm = (ms: number, what: string) => {
    clearTimeout(timer)
    timer = setTimeout(() => { const e = new Error(`download stalled: ${what}`); ac.abort(e); src?.destroy(e) }, ms)
  }
  try {
    arm(o.connectMs ?? 30_000, 'no response')
    const res = await (o.fetch ?? ((u, i) => globalThis.fetch(u, i)))(o.url, { signal: ac.signal })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const total = Number(res.headers.get('content-length')) || null
    const hash = createHash('sha256')
    let received = 0
    o.onProgress?.(0, total)
    arm(o.idleMs ?? 60_000, 'no data')
    src = Readable.fromWeb(res.body as never)
    src.on('data', (c: Buffer) => { arm(o.idleMs ?? 60_000, 'no data'); hash.update(c); received += c.length; o.onProgress?.(received, total) })
    await pipeline(src, fs.createWriteStream(part))
    if (o.sha256 && hash.digest('hex') !== o.sha256.toLowerCase()) throw new Error('checksum mismatch')
    fs.renameSync(part, o.dest)
    if (o.sha256) markVerified(o.dest, o.sha256.toLowerCase())
  } catch (e) {
    fs.rmSync(part, { force: true })
    throw e
  } finally { clearTimeout(timer) }
}

interface Sidecar { sha256: string; size: number; mtimeMs: number }
const side = (file: string) => `${file}.verified`
export function markVerified(file: string, sha256: string): void {
  const st = fs.statSync(file)
  fs.writeFileSync(side(file), JSON.stringify({ sha256, size: st.size, mtimeMs: st.mtimeMs } satisfies Sidecar))
}
const hashFile = async (file: string): Promise<string> => { const h = createHash('sha256'); await pipeline(fs.createReadStream(file), h); return h.digest('hex') }
const warned = new Set<string>()

/**
 * Integrity before load. A `<file>.verified` sidecar naming the pinned hash plus the file's current size and mtime is trusted (cheap);
 * otherwise the file is re-hashed once. A mismatch moves the file to `<file>.bad` and throws, so it is never loaded. No pin: warn once, allow.
 * `what` names the model in the error.
 */
export async function verifyPinned(file: string, sha256: string | undefined, what = 'model', warn: (m: string) => void = console.warn): Promise<void> {
  if (!sha256) { if (!warned.has(file)) { warned.add(file); warn(`${what} ${path.basename(file)} has no pinned checksum; loading it unchecked`) } return }
  const want = sha256.toLowerCase(), st = fs.statSync(file)
  try {
    const sc = JSON.parse(fs.readFileSync(side(file), 'utf8')) as Sidecar
    if (sc.sha256 === want && sc.size === st.size && sc.mtimeMs === st.mtimeMs) return
  } catch { /* no or unreadable sidecar: hash below */ }
  if ((await hashFile(file)) === want) { markVerified(file, want); return }
  fs.rmSync(side(file), { force: true })
  fs.renameSync(file, `${file}.bad`)
  throw new IntegrityError(what)
}
export class IntegrityError extends Error {
  constructor(what: string) { super(`The ${what} file failed its integrity check and was set aside.`) }
}
