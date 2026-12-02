import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { CODE_ATTACH_LIMITS as L } from '@boathouse/protocol'
import { imageSize } from '../../image.js'
import { HttpError } from '../../util.js'

const run = promisify(execFile)
/** Test seam: the resizer (macOS `sips`). */
export const resizer = { bin: '/usr/bin/sips' }

/** Width and height of any image kind we accept: PNG and JPEG from their headers, GIF from its screen descriptor, WebP by asking the resizer. */
async function dims(b: Buffer, file: string): Promise<{ w: number; h: number } | undefined> {
  const s = imageSize(b)
  if (s) return s
  if (b.toString('latin1', 0, 3) === 'GIF') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) }
  try {
    const out = (await run(resizer.bin, ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { timeout: 20_000 })).stdout
    const w = Number(/pixelWidth: (\d+)/.exec(out)?.[1]), h = Number(/pixelHeight: (\d+)/.exec(out)?.[1])
    return w && h ? { w, h } : undefined
  } catch { return undefined }
}
export const tooBig = (b: Buffer, d?: { w: number; h: number }): boolean => b.length > L.imageBytes || !d || Math.max(d.w, d.h) > L.imagePx

/**
 * The API refuses an image over 5 MB (base64 grows it by a third, so the file is held to 3.75 MB) or 8000 px, and one it refused stays in the history and breaks
 * every later turn. So a bigger picture (a Retina screenshot) is shrunk here, to a PNG if that fits and else a JPEG, and the sniffed result is what is stored.
 */
export async function fitImage(bytes: Buffer): Promise<Buffer> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bh-img-'))
  try {
    const src = path.join(dir, 'in'); fs.writeFileSync(src, bytes, { mode: 0o600 })
    const d = await dims(bytes, src)
    if (!tooBig(bytes, d)) return bytes
    if (!fs.existsSync(resizer.bin)) throw new HttpError(413, 'That picture is too large to send (over 3.75 MB or 7900 px). Shrink it first.')
    let side = Math.min(d ? Math.max(d.w, d.h) : 4096, 4096)
    for (let i = 0; i < 5; i++, side = Math.floor(side * 0.7)) {
      for (const fmt of i === 0 ? ['png', 'jpeg'] : ['jpeg']) {
        const out = path.join(dir, `out-${i}.${fmt === 'jpeg' ? 'jpg' : 'png'}`)
        try { await run(resizer.bin, ['-Z', String(side), '-s', 'format', fmt, ...(fmt === 'jpeg' ? ['-s', 'formatOptions', '80'] : []), src, '--out', out], { timeout: 30_000 }) } catch { continue }
        const got = fs.readFileSync(out)
        if (got.length <= L.imageBytes && Math.max(...Object.values(imageSize(got) ?? { w: 0, h: 0 })) <= L.imagePx) return got
      }
    }
    throw new HttpError(413, 'That picture could not be shrunk enough to send. Try a smaller one.')
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(400, 'That picture could not be read.')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
