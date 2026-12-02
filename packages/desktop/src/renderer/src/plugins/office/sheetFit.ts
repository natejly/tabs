// Pure text-fit maths for wrapped spreadsheet cells: how many lines a string takes in a given width, and the row height that holds them. No DOM.

/** Line height as a multiple of the font size (the grid draws wrapped cells at this). */
export const WRAP_LINE = 1.2
/** Excel's own cap on a row (409pt) in px. */
export const MAX_ROW_PX = 545
const PAD_Y = 4

/**
 * Lines `text` takes when wrapped to `width` px, as CSS `white-space: pre-wrap; word-break: break-word` lays it out: hard newlines
 * start a line, words wrap at spaces, and a single word wider than the cell breaks across lines. `measure` gives a string's width in px.
 */
export function wrapLineCount(text: string, width: number, measure: (s: string) => number): number {
  if (!(width > 0)) return 1
  let lines = 0
  for (const para of text.split(/\r\n|\r|\n/)) {
    lines++
    if (!para) continue
    let cur = 0
    const space = measure(' ')
    const words = para.split(' ')
    for (let i = 0; i < words.length; i++) {
      const w = words[i]!
      if (!w) { cur += space; continue }
      const ww = measure(w)
      const gap = cur > 0 ? space : 0
      if (cur + gap + ww <= width) { cur += gap + ww; continue }
      if (cur > 0) { lines++; cur = 0 }
      if (ww <= width) { cur = ww; continue }
      // a word wider than the cell: fill lines character by character
      let run = 0
      for (const ch of w) {
        const cw = measure(ch)
        if (run + cw > width && run > 0) { lines++; run = 0 }
        run += cw
      }
      cur = run
    }
  }
  return lines
}

/** Row height in px that holds `lines` lines of `fontPx` text. */
export const heightForLines = (lines: number, fontPx: number): number => Math.min(MAX_ROW_PX, Math.ceil(lines * fontPx * WRAP_LINE + PAD_Y))

/** Whole lines that fit in a cell `h` px tall; at least one. */
export const linesThatFit = (h: number, fontPx: number): number => Math.max(1, Math.floor((h - 2) / (fontPx * WRAP_LINE)))
