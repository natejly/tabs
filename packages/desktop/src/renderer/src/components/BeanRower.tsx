import type { AgentStatus } from '@boathouse/protocol'
import { useId, type CSSProperties, type ReactNode } from 'react'
import { bladeFor, CALLS, COLORS, patternInk, type Blade } from '../lib/bean'
import { BladePattern } from './BladePattern'
import { PebbleShape } from './Pebble'

const HAND = '#FBE6D3'

function Fx({ st }: { st: AgentStatus }): ReactNode {
  switch (st) {
    case 'idle': return [[80, 24, 8, 0], [86, 17, 10, 1.2], [93, 9, 12, 2.4]].map(([x, y, f, d]) => (
      <text key={x} className="zz ov-z" x={x} y={y} fontSize={f} fontStyle="italic" fontFamily="Georgia, serif" style={{ animationDelay: `${d}s` }}>z</text>
    ))
    case 'thinking': return (
      <>
        {[[79, 25, 1.6, 0], [84, 19, 2.5, .25], [92, 11, 4.2, .5]].map(([x, y, r, d]) => <circle key={x} className="bub ov-bub" cx={x} cy={y} r={r} strokeWidth=".7" style={{ animationDelay: `${d}s` }} />)}
        <g className="bub" style={{ animationDelay: '.5s' }}><circle cx="90.4" cy="11" r=".7" fill="var(--muted)" /><circle cx="92.2" cy="11" r=".7" fill="var(--muted)" /><circle cx="94" cy="11" r=".7" fill="var(--muted)" /></g>
      </>
    )
    case 'working': return (
      <>
        <path className="sweat" d="M77,29 Q80.5,34 77,36.5 Q73.5,34 77,29 Z" fill="#8FD0F2" stroke="#4A9CC8" strokeWidth=".6" />
        {[[6, -3], [7, 0], [8, 3], [112, -3], [113, 0], [114, 3]].map(([x, dx]) => <circle key={x} className="drop" cx={x} cy="68" r="1.1" fill="#9FD3EA" style={{ '--dx': `${dx}px` } as CSSProperties} />)}
      </>
    )
    case 'waiting': return (
      <>
        {[5, 115].map((x) => (
          <g key={x}>
            <ellipse className="rip" cx={x} cy="70" rx="5" ry="1.6" strokeWidth="1" />
            <ellipse className="rip r2" cx={x} cy="70" rx="5" ry="1.6" strokeWidth="1" />
          </g>
        ))}
        <g className="bang"><circle className="ov-hold" cx="89" cy="16" r="6.5" /><text x="89" y="20" fontSize="10" fontWeight="800" textAnchor="middle" fill="#fff" fontFamily="system-ui">!</text></g>
      </>
    )
  }
}

/** One oar: handle through the oarlock to a blade lying on the water. */
function Oar({ side, b, clip }: { side: 'L' | 'R'; b: Blade; clip: string }) {
  const L = side === 'L', hx = L ? 46 : 74, bx = L ? 6 : 114, ang = L ? 7.4 : -7.4
  return (
    <g className={`oar${side}`}>
      <line x1={hx} y1="61" x2={L ? 3 : 117} y2="67.6" stroke="#B98A55" strokeWidth="1.6" strokeLinecap="round" />
      <g className="blade"><g transform={`rotate(${ang} ${bx} 67.2)`}>
        <ellipse cx={bx} cy="67.2" rx="7" ry="3" fill={COLORS[b.base]} />
        {b.pattern !== 'solid' && <g clipPath={`url(#${clip})`}><BladePattern pattern={b.pattern} ink={patternInk(COLORS[b.base])} x={bx - 7} y={64.2} w={14} h={6} /></g>}
        <ellipse cx={bx} cy="67.2" rx="7" ry="3" fill="none" stroke="var(--edge)" strokeWidth=".6" />
      </g></g>
      <circle cx={hx} cy="61" r="3.3" fill={HAND} stroke="var(--edge)" strokeWidth=".7" />
    </g>
  )
}

const WAVES = [69, 75, 81, 87, 93, 99, 105]

/** Pebble rower scene (in-chat presence): the full 120x100 stage with effects, or a bare boat when `fx` is false. Frozen unless `live`. */
export function BeanRower({ agent, status, size, fx = true, live }: {
  agent: { id?: string; name?: string; color?: string; blade?: string }
  status: AgentStatus
  size: number
  /** scene: draw sky, water and overlay effects (false = bare boat + rower, transparent) */
  fx?: boolean
  /** animate; otherwise frozen */
  live?: boolean
}) {
  const uid = useId()
  const k = `k${uid}`, h = `h${uid}`
  const b = bladeFor(agent)
  const still = !live
  const bean = (
    <g className="body">
      <g transform="translate(41 26) scale(.38)"><PebbleShape agent={agent} status={status} edgeWidth={2.4} /></g>
    </g>
  )
  const label = `${agent.name ?? 'Bot'}, ${CALLS[status]}`
  return (
    <div className={fx ? 'rower-scene' : undefined} style={{ width: size }}>
    <svg className={`rower st-${status}${still ? ' still' : ''}`} viewBox={fx ? '0 0 120 100' : '0 22 120 54'} role="img" aria-label={label}>
      <defs>
        <clipPath id={k}><rect x="0" y="66" width="120" height="40" /></clipPath>
        {([['L', 6], ['R', 114]] as const).map(([sd, cx]) => <clipPath key={sd} id={`${k}${sd}`}><ellipse cx={cx} cy="67.2" rx="7" ry="3" /></clipPath>)}
        <clipPath id={h}><ellipse cx="60" cy="70" rx="26" ry="5.5" /></clipPath>
      </defs>
      {fx && <>
        <rect className="sky" width="120" height="100" /><rect className="water" y="66" width="120" height="40" />
        <g clipPath={`url(#${k})`}><g className="waves">
          {WAVES.map((y, i) => <path key={y} className="wl" d={`M-30,${y} H150`} strokeDasharray={`${6 + i} ${10 + i * 2}`} strokeDashoffset={i * 7} />)}
        </g></g>
      </>}
      <g className="boat">
        <path className="grip" d="M44,64 H30 M76,64 H90 M30,64 V61 M90,64 V61" strokeWidth="1.6" strokeLinecap="round" />
        <ellipse cx="60" cy="70" rx="26" ry="5.5" fill="#F4F4EF" /><g clipPath={`url(#${h})`}><rect x="30" y="69.4" width="60" height="1.9" fill={COLORS[b.base]} /></g>
        <ellipse className="edge" cx="60" cy="70" rx="26" ry="5.5" strokeWidth=".8" />
        {bean}
        <Oar side="L" b={b} clip={`${k}L`} /><Oar side="R" b={b} clip={`${k}R`} />
      </g>
      {fx && <g className="fx"><Fx st={status} /></g>}
    </svg>
    </div>
  )
}
