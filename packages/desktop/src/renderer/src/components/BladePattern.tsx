import type { BladePattern as Pattern } from '@boathouse/protocol'
import type { ReactNode } from 'react'

const CELLS = [...Array(8).keys()]

/** Each pattern as shapes in a 100x100 box (the unisuit), drawn in `ink`. */
function shapes(p: Pattern, ink: string): ReactNode {
  switch (p) {
    case 'solid': return null
    case 'stripes': return [14, 34, 54, 74].map((x) => <rect key={x} x={x} y="0" width="10" height="100" fill={ink} />)
    case 'hoops': return [8, 66, 82].map((y) => <rect key={y} x="0" y={y} width="100" height="10" fill={ink} />)
    case 'chevron': return <path d="M0,56 L50,82 L100,56 L100,70 L50,96 L0,70 Z" fill={ink} />
    case 'quarters': return <path d="M0,0 H50 V50 H0 Z M50,50 H100 V100 H50 Z" fill={ink} />
    case 'spots': return [[20, 22], [80, 22], [14, 70], [86, 70], [50, 80], [32, 92], [68, 92]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="7" fill={ink} />)
    case 'cross': return <path d="M44,0 H56 V100 H44 Z M0,68 H100 V80 H0 Z" fill={ink} />
    case 'diagonal': return [-40, -10, 20, 50, 80].map((x) => <path key={x} d={`M${x},100 L${x + 100},0 L${x + 112},0 L${x + 12},100 Z`} fill={ink} />)
    case 'checks': return CELLS.flatMap((r) => CELLS.filter((c) => (r + c) % 2).map((c) => <rect key={`${r}${c}`} x={c * 12.5} y={r * 12.5} width="12.5" height="12.5" fill={ink} />))
  }
}

/** A blade pattern drawn over the box (x, y, w, h); the caller clips it to the shape. Non-square boxes stretch the pattern (oar blades). */
export function BladePattern({ pattern, ink, x = 0, y = 0, w = 100, h = 100 }: { pattern: Pattern; ink: string; x?: number; y?: number; w?: number; h?: number }) {
  if (pattern === 'solid') return null
  return <g transform={`translate(${x} ${y}) scale(${w / 100} ${h / 100})`}>{shapes(pattern, ink)}</g>
}
