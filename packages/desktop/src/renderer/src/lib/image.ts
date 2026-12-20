import type { ImageInput } from '@boathouse/protocol'

export const MAX_EDGE = 2048
export const MAX_BYTES = 4.5 * 1024 * 1024
/** Resize images off keeps an original up to this size. */
export const KEEP_ORIGINAL_BYTES = 10 * 1024 * 1024

/** Target size with the long edge capped at `max` (never upscales). */
export function fitSize(w: number, h: number, max = MAX_EDGE): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h))
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }
}

const b64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })

/** Downscale to ≤2048 px (EXIF-oriented) and re-encode ≤4.5 MB: PNG when it has transparency, else JPEG. Small files pass through. */
export async function prepareImage(file: File, resize = true): Promise<ImageInput> {
  if (!resize && file.size <= KEEP_ORIGINAL_BYTES) return { mediaType: file.type, dataBase64: await b64(file) } // Settings > Chat > Resize images off: the original as is
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  const { w, h } = fitSize(bmp.width, bmp.height)
  if (w === bmp.width && h === bmp.height && file.size <= MAX_BYTES && file.type !== 'image/jpeg') {
    bmp.close()
    return { mediaType: file.type, dataBase64: await b64(file) } // ponytail: JPEGs always re-encode so EXIF rotation is baked in
  }
  const c = new OffscreenCanvas(w, h)
  const g = c.getContext('2d')!
  g.drawImage(bmp, 0, 0, w, h)
  bmp.close()
  const alpha = file.type !== 'image/jpeg' && g.getImageData(0, 0, w, h).data.some((v, i) => i % 4 === 3 && v < 255)
  if (alpha) {
    const blob = await c.convertToBlob({ type: 'image/png' })
    if (blob.size <= MAX_BYTES) return { mediaType: 'image/png', dataBase64: await b64(blob) }
  }
  let blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })
  for (let q = 0.75; blob.size > MAX_BYTES && q > 0.3; q -= 0.1) blob = await c.convertToBlob({ type: 'image/jpeg', quality: q })
  return { mediaType: 'image/jpeg', dataBase64: await b64(blob) }
}
