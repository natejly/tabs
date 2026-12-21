import { contrast } from '@boathouse/protocol'

/** Fill for graphite / multicolour / unknown system accents; white text on it is 5.0:1. */
export const TABS_BLUE = '#0b6cdb'

const hex2 = (n: number): string => Math.round(Math.max(0, Math.min(255, n * 255))).toString(16).padStart(2, '0')

/** The Liquid Glass accent (selected Bot row, owner bubble): the system colour darkened until white text passes 4.5:1. */
export function glassAccent(hex: string | null): { fill: string; fg: '#ffffff' } {
  const fg = '#ffffff' as const
  const m = hex && /^#?([0-9a-f]{6})/i.exec(hex)
  if (!m) return { fill: TABS_BLUE, fg }
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  let l = (max + min) / 2
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1))
  if (s < 0.12) return { fill: TABS_BLUE, fg } // graphite
  const h = d === 0 ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  const rgb = (L: number): string => {
    const c = (1 - Math.abs(2 * L - 1)) * s, x = c * (1 - Math.abs((h % 2) - 1)), o = L - c / 2
    const [a, b2, c2] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h) % 6]
    return '#' + [a, b2, c2].map((v) => hex2(v + o)).join('')
  }
  let fill = rgb(l)
  while (contrast(fg, fill) < 4.5 && l > 0.05) { l -= 0.005; fill = rgb(l) }
  return { fill, fg }
}
