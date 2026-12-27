import { MESSAGE_IMAGE_BYTES, MESSAGE_IMAGES, type ImageInput } from '@boathouse/protocol'

export const MAX_EDGE = 2048
export const MAX_BYTES = 4.5 * 1024 * 1024
/** Resize images off keeps an original up to this size. */
export const KEEP_ORIGINAL_BYTES = 10 * 1024 * 1024

const bytesOf = (im: ImageInput): number => im.dataBase64.length * 0.75
/** The most one picture inside a message can weigh (the server refuses a bigger one). */
const ONE_MAX = 5 * 1024 * 1024
/** Which prepared pictures still fit in the message next to `have`; the rest go along as files, so none is dropped or refuses the send. */
export function splitForMessage<T extends { image: ImageInput }>(have: ImageInput[], add: T[]): { inline: T[]; files: T[] } {
  let n = have.length, bytes = have.reduce((s, im) => s + bytesOf(im), 0)
  const inline: T[] = [], files: T[] = []
  for (const x of add) {
    const size = bytesOf(x.image)
    if (n >= MESSAGE_IMAGES || size > ONE_MAX || bytes + size > MESSAGE_IMAGE_BYTES) { files.push(x); continue }
    n++; bytes += size; inline.push(x)
  }
  return { inline, files }
}

/** A prepared picture that goes along as a file: the copy a model can be shown, since the original may be too big for one. The original itself when that is what was kept. */
export function imageFile(im: ImageInput, from: File): File {
  const bytes = Uint8Array.from(atob(im.dataBase64), (c) => c.charCodeAt(0))
  if (im.mediaType === from.type && bytes.length === from.size) return from
  const name = im.mediaType === from.type ? from.name : `${from.name.replace(/\.[^.]*$/, '')}.${im.mediaType === 'image/png' ? 'png' : 'jpg'}`
  return new File([bytes], name, { type: im.mediaType })
}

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
