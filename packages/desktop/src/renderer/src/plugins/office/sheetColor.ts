// Colour resolution shared by styles and conditional formats (own file: those two import each other's types).
const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333']
/** Office's default palette, in the order theme="n" indexes it (lt1, dk1, lt2, dk2, accent1-6, hlink, folHlink). */
export const DEFAULT_THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72']

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')
/** Excel's tint: lighten (>0) or darken (<0) the colour's luminance in HLS space. */
export function tint(hex: string, t: number): string {
  if (!t) return `#${hex.toLowerCase()}`
  const r = parseInt(hex.slice(0, 2), 16) / 255, g = parseInt(hex.slice(2, 4), 16) / 255, b = parseInt(hex.slice(4, 6), 16) / 255
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let h = 0, s = 0, l = (mx + mn) / 2
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1))
    h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60; if (h < 0) h += 360
  }
  l = t < 0 ? l * (1 + t) : l * (1 - t) + t
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2
  const [r1, g1, b1] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  return `#${hex2((r1! + m) * 255)}${hex2((g1! + m) * 255)}${hex2((b1! + m) * 255)}`
}

/** A color element (`<color rgb|theme|indexed|auto tint>`) as #rrggbb, or undefined for "automatic". */
export function colorOf(e: Element | undefined | null, theme: string[] = DEFAULT_THEME): string | undefined {
  if (!e) return undefined
  const t = Number(e.getAttribute('tint') ?? 0) || 0
  const v = e.getAttribute('rgb')
  if (v && /^[0-9A-Fa-f]{6,8}$/.test(v)) return tint(v.slice(-6).toUpperCase(), t)
  const th = e.getAttribute('theme')
  if (th !== null && th !== '') { const c = theme[Number(th)]; return c ? tint(c, t) : undefined }
  const i = e.getAttribute('indexed')
  if (i !== null && i !== '') { const c = INDEXED[Number(i)]; return c ? tint(c, t) : undefined } // 64/65 are "system" colours: automatic
  return undefined
}
