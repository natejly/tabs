/** Word-style thumbnails are a whole page with the text a few pixels tall. These helpers find where the ink is so the card can show the top-left of the content at reading size. (Spreadsheets arrive from the server already drawn as a grid.) */
import { WHITE } from './artColors'
export const CROP_EXT = /\.(docx?|odt|rtf)$/i

export interface Box { x0: number; y0: number; x1: number; y1: number }
/** Bounding box of the non-white pixels (RGBA data), or null for a blank image. */
export function inkBox(d: ArrayLike<number>, w: number, h: number): Box | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * 4
    if (d[o + 3]! < 16) continue
    if (d[o]! < 235 || d[o + 1]! < 235 || d[o + 2]! < 235) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 }
}

/** The source rectangle to draw: `frac` of the page width (0.5 puts 12pt body text at about 12px on a card), starting at the ink's left edge and top, as tall as the card's aspect asks. */
export function cropRect(box: Box, w: number, h: number, aspect: number, frac = 0.5): { sx: number; sy: number; sw: number; sh: number } {
  const pad = Math.round(w * 0.02)
  const sw = Math.min(w, Math.round(w * frac))
  const sx = Math.min(w - sw, Math.max(0, box.x0 - pad))
  const sy = Math.min(Math.max(0, box.y0 - pad), Math.max(0, h - 1))
  const sh = Math.min(h - sy, Math.round(sw / aspect))
  return { sx, sy, sw, sh }
}

const done = new Map<string, Promise<string | null>>()
/** An object URL for the cropped picture, or null when it cannot be read (the card then shows the plain thumbnail). */
export function cropThumb(url: string, aspect: number): Promise<string | null> {
  let p = done.get(url)
  if (!p) {
    p = new Promise<string | null>((resolve) => {
      const img = new Image()
      img.onload = () => {
        try {
          const scale = Math.min(1, 400 / img.naturalWidth)
          const sw = Math.max(1, Math.round(img.naturalWidth * scale)), sh = Math.max(1, Math.round(img.naturalHeight * scale))
          const probe = document.createElement('canvas'); probe.width = sw; probe.height = sh
          const pc = probe.getContext('2d', { willReadFrequently: true })!
          pc.drawImage(img, 0, 0, sw, sh)
          const box = inkBox(pc.getImageData(0, 0, sw, sh).data, sw, sh)
          if (!box) return resolve(null)
          const r = cropRect({ x0: box.x0 / scale, y0: box.y0 / scale, x1: box.x1 / scale, y1: box.y1 / scale }, img.naturalWidth, img.naturalHeight, aspect)
          const out = document.createElement('canvas'); out.width = 480; out.height = Math.round(480 / aspect)
          const oc = out.getContext('2d')!
          oc.fillStyle = WHITE; oc.fillRect(0, 0, out.width, out.height)
          oc.imageSmoothingQuality = 'high'
          oc.drawImage(img, r.sx, r.sy, r.sw, r.sh, 0, 0, out.width, Math.round(r.sh * (out.width / r.sw)))
          out.toBlob((b) => resolve(b ? URL.createObjectURL(b) : null), 'image/png')
        } catch { resolve(null) }
      }
      img.onerror = () => resolve(null)
      img.src = url
    })
    done.set(url, p)
  }
  return p
}
