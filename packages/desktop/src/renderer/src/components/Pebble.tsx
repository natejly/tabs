import type { AgentStatus } from '@boathouse/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import { bladeFor, COLORS, CALLS, inkFor, patternInk } from '../lib/bean'
import { BladePattern } from './BladePattern'

type Who = { id?: string; name?: string; color?: string; blade?: string }

// Ported from docs/branding/boathouse-icon-abstract.html, option A "Pebble".
const SHAPE = 'M50,6 C84,6 94,16 94,50 C94,84 84,94 50,94 C16,94 6,84 6,50 C6,16 16,6 50,6 Z'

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
export function PebbleShape({ agent, status, edge, edgeWidth = 1, motion = false, happy = false, onDone }: { agent: Who; status: AgentStatus; edge?: string; edgeWidth?: number; motion?: boolean; happy?: boolean; onDone?: () => void }) {
  const k = `pb${useId()}`
  const b = bladeFor(agent)
  const base = COLORS[b.base], ink = inkFor(base)
  const body = (
    <>
      <linearGradient id={`${k}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".14" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient>
      <path d={SHAPE} fill={base} />
      {b.pattern !== 'solid' && (
        <>
          <clipPath id={`${k}c`}><path d={SHAPE} /></clipPath>
          <mask id={`${k}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
            <rect width="100" height="100" fill="#fff" />
            <rect x="25" y="31" width="50" height="30" rx="15" fill="#000" filter={`url(#${k}f)`} />
          </mask>
          <filter id={`${k}f`} x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="2.5" /></filter>
          <g clipPath={`url(#${k}c)`}><g mask={`url(#${k}m)`}><BladePattern pattern={b.pattern} ink={patternInk(base)} /></g></g>
        </>
      )}
      <path d={SHAPE} fill={`url(#${k}g)`} />
      <path d={SHAPE} fill="none" stroke={edge ?? `color-mix(in srgb, ${base} 80%, #000)`} strokeWidth={edgeWidth} />
      {eyes(status, ink, base, happy)}
    </>
  )
  return motion ? <g className="pbm" onAnimationEnd={e => { if (e.target === e.currentTarget) onDone?.() }}>{body}</g> : body
}

/** Agent icon: a rounded square painted like the agent's blade, with eyes showing its status. Animated per status; busy -> idle plays a happy squish. */
export function Pebble({ agent, status, size }: { agent: Who; status: AgentStatus; size: number }) {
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
