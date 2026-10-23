import type { ImageInput } from '@boathouse/protocol'
import { HttpError } from './util.js'

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_IMAGE_PX = 8000

/** Width/height from PNG IHDR or JPEG SOFn header bytes; undefined for other formats or truncated data. */
export function imageSize(b: Buffer): { w: number; h: number } | undefined {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return undefined
    const m = b[i + 1]
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) }
    i += m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) ? 2 : 2 + b.readUInt16BE(i + 2)
  }
}

/** Reject images the API would refuse, before they enter (and poison) the session history. */
export function checkImage(im: ImageInput): void {
  if (im.dataBase64.length * 0.75 > MAX_IMAGE_BYTES) throw new HttpError(400, 'Image is too large; max 5 MB')
  const s = imageSize(Buffer.from(im.dataBase64.slice(0, 65536), 'base64'))
  if (s && Math.max(s.w, s.h) > MAX_IMAGE_PX) throw new HttpError(400, `Image is too large; max ${MAX_IMAGE_PX} px on a side`)
}
