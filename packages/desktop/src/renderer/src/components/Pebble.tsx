import type { AgentStatus } from '@grokbot/protocol'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { COLORS, CALLS, deriveBlade, lum, type BladePattern } from '../lib/bean'

// Ported from docs/branding/boathouse-icon-abstract.html, option A "Pebble".
const SHAPE = 'M50,6 C84,6 94,16 94,50 C94,84 84,94 50,94 C16,94 6,84 6,50 C6,16 16,6 50,6 Z'

/** Pattern geometry in the 6..94 box; spots stay clear of the eyes (y < 34 or y > 62). */
function pattern(p: BladePattern, a: string): ReactNode {
  const r = (x: number, y: number, w: number, h: number) => <rect key={`${x}${y}`} x={6 + x * 88} y={6 + y * 88} width={w * 88} height={h * 88} fill={a} />
  switch (p) {
    case 'tipped': return r(0, 0, 1, .22)
    case 'hooped': return r(0, .68, 1, .14)
    case 'double-hooped': return <>{r(0, .56, 1, .08)}{r(0, .72, 1, .08)}</>
    case 'striped': return r(.43, 0, .14, 1)
    case 'chevron': return <polyline points="6,94 50,60 94,94" fill="none" stroke={a} strokeWidth="10.5" />
    case 'halves': return r(.5, 0, .5, 1)
    case 'quarters': return <>{r(0, 0, .5, .5)}{r(.5, .5, .5, .5)}</>
    case 'spots': return <>{[[26, 24, 5], [74, 22, 4.5], [30, 78, 5], [70, 74, 4.5]].map(([x, y, rad]) => <circle key={x} cx={x} cy={y} r={rad} fill={a} />)}</>
    default: return null
  }
}

function eyes(st: AgentStatus, ink: string, ring: string, happy = false) {
  const x = 50, y = 46, s = 1.25, d = 7.5 * s, r = 3.6 * s
  const dot = (cx: number, cy: number, k = 1) => <circle key={cx} cx={cx} cy={cy} r={r * k} fill={ink} stroke={ring} strokeWidth={2.2 * s} paintOrder="stroke" />
  const ln = (cx: number) => <path key={cx} d={`M${cx - 3.6 * s},${y + (happy ? 1.5 : 0)} Q${cx},${y + (happy ? -2.5 : 3) * s} ${cx + 3.6 * s},${y + (happy ? 1.5 : 0)}`} fill="none" stroke={ink} strokeWidth={2.4 * s} strokeLinecap="round" />
  switch (st) {
    case 'idle': return <g>{ln(x - d)}{ln(x + d)}</g>
    case 'thinking': return <g className="look"><g className="eyes">{dot(x - d + 1.6 * s, y - 1.6 * s)}{dot(x + d + 1.6 * s, y - 1.6 * s)}</g></g>
    case 'working': return <><g className="eyes">{dot(x - d, y)}{dot(x + d, y)}</g><path d={`M${x - d - 4 * s},${y - 7 * s} L${x - d + 3 * s},${y - 5.4 * s} M${x + d + 4 * s},${y - 7 * s} L${x + d - 3 * s},${y - 5.4 * s}`} stroke={ink} strokeWidth={2 * s} strokeLinecap="round" /></>
    case 'waiting': return <g className="eyes">{dot(x - d, y, 1.25)}{dot(x + d, y, 1.25)}</g>
  }
}

/** The pebble's 100-unit drawing, for nesting in any SVG: blade-painted body, edge, status eyes. */
export function PebbleShape({ agent, status, edge = 'var(--pb-edge)', edgeWidth = 1.5, motion = false, happy = false, onDone }: { agent: { id?: string; name?: string }; status: AgentStatus; edge?: string; edgeWidth?: number; motion?: boolean; happy?: boolean; onDone?: () => void }) {
  const k = `pb${useId()}`
  const b = deriveBlade(agent.id ?? agent.name ?? 'bot')
  const base = COLORS[b.base], ink = lum(base) < .25 ? '#F7F5EE' : '#1B1D22'
  const body = (
    <>
      <clipPath id={k}><path d={SHAPE} /></clipPath>
      <g clipPath={`url(#${k})`}><rect width="100" height="100" fill={base} />{pattern(b.pattern, COLORS[b.accent])}</g>
      <path d={SHAPE} fill="none" stroke={edge} strokeWidth={edgeWidth} />
      {eyes(status, ink, base, happy)}
    </>
  )
  return motion ? <g className="pbm" onAnimationEnd={e => { if (e.target === e.currentTarget) onDone?.() }}>{body}</g> : body
}

/** Agent icon: a rounded square painted like the agent's blade, with eyes showing its status. Animated per status; busy -> idle plays a happy squish. */
export function Pebble({ agent, status, size }: { agent: { id?: string; name?: string }; status: AgentStatus; size: number }) {
  const prev = useRef(status)
  const delay = useRef(`${-Math.random() * 4.6}s`)
  const [happy, setHappy] = useState(false)
  useEffect(() => {
    const was = prev.current
    prev.current = status
    setHappy(status === 'idle' && was !== 'idle' && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [status])
  return (
    <div className="pb" data-status={status} data-happy={happy || undefined} style={{ width: size, height: size, '--bd': delay.current } as React.CSSProperties}>
      <svg viewBox="0 0 100 100" role="img" aria-label={`${agent.name ?? 'Bot'}, ${CALLS[status]}`}>
        <PebbleShape agent={agent} status={status} motion happy={happy} onDone={() => setHappy(false)} />
      </svg>
    </div>
  )
}
