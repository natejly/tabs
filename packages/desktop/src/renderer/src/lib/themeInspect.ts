import { THEME_TOKENS, type ThemeToken } from '@boathouse/protocol'

export type Paint = 'background' | 'border' | 'text'
export interface Found { paint: Paint; token: ThemeToken }

/** `rgb(r, g, b)` / `rgba(...)` from getComputedStyle -> #rrggbb, or null when it is transparent or not a plain colour. */
export function rgbToHex(c: string): string | null {
  const m = /^rgba?\(\s*(\d+)[ ,]+(\d+)[ ,]+(\d+)(?:[ ,/]+([\d.]+%?))?\s*\)$/.exec(c.trim())
  if (!m) return null
  if (m[4] !== undefined && parseFloat(m[4]) === 0) return null
  return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')
}

/** Which theme tokens paint this element: its own text and border colour, and the nearest ancestor's background that is a token colour. Exact matches only: derived (mixed) colours name nothing. */
export function inspectElement(el: Element, tokens: Partial<Record<ThemeToken, string>>): Found[] {
  const byHex = new Map<string, ThemeToken>()
  for (const k of THEME_TOKENS) { const v = tokens[k]; if (v && !byHex.has(v.toLowerCase())) byHex.set(v.toLowerCase(), k) }
  const out: Found[] = []
  const cs = getComputedStyle(el)
  const text = byHex.get(rgbToHex(cs.color) ?? '')
  if (text) out.push({ paint: 'text', token: text })
  const border = byHex.get(rgbToHex(cs.borderTopColor) ?? '')
  if (border && parseFloat(cs.borderTopWidth) > 0) out.push({ paint: 'border', token: border })
  for (let n: Element | null = el; n; n = n.parentElement) {
    const hex = rgbToHex(getComputedStyle(n).backgroundColor)
    if (!hex) continue
    const bg = byHex.get(hex)
    if (bg) out.push({ paint: 'background', token: bg })
    break // the first opaque background is what shows; if it is not a token colour there is nothing to name
  }
  return out
}
