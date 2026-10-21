import type { AgentStatus } from '@grokbot/protocol'
import { useId, useRef, type CSSProperties, type ReactNode } from 'react'
import { CALLS, COLORS, deriveBlade, type Blade } from '../lib/bean'

export const MOCHI = '#FBE6D3'
const DARK = '#1B1D22', CHEEK = '#FF8FA3'

export function Pattern({ p, accent, x, y, w, h }: { p: Blade['pattern']; accent: string; x: number; y: number; w: number; h: number }) {
  const r = (a: number, b: number, c: number, d: number, k = `${a}${b}`) => <rect key={k} x={x + a * w} y={y + b * h} width={c * w} height={d * h} fill={accent} />
  switch (p) {
    case 'tipped': return r(0, .78, 1, .22)
    case 'hooped': return r(0, .4, 1, .2)
    case 'double-hooped': return <>{r(0, .22, 1, .14)}{r(0, .56, 1, .14)}</> // not in the rower draft; two thin hoops
    case 'striped': return r(.42, 0, .16, 1)
    case 'chevron': return <polyline points={`${x},${y + .2 * h} ${x + w / 2},${y + .75 * h} ${x + w},${y + .2 * h}`} fill="none" stroke={accent} strokeWidth="3" />
    case 'halves': return r(.5, 0, .5, 1)
    case 'quarters': return <>{r(0, 0, .5, .5)}{r(.5, .5, .5, .5)}</>
    case 'spots': return <>{[[.25, .35], [.5, .62], [.75, .35]].map(([a, b]) => <circle key={a} cx={x + a * w} cy={y + b * h} r="2.2" fill={accent} />)}</>
    default: return null
  }
}

export function Face({ st, x, y, s, delay }: { st: AgentStatus; x: number; y: number; s: number; delay: string }) {
  const ln = (d: string) => <path d={d} fill="none" stroke={DARK} strokeWidth={2.2 * s} strokeLinecap="round" strokeLinejoin="round" />
  const dx = 9 * s, m = y + 9 * s
  const eye = (cx: number, cy: number, k = 1) => (
    <>
      <ellipse cx={cx} cy={cy} rx={5 * s * k} ry={6 * s * k} fill={DARK} />
      <circle cx={cx + 1.8 * s * k} cy={cy - 2.3 * s * k} r={2.1 * s * k} fill="#fff" />
      <circle cx={cx - 1.7 * s * k} cy={cy + 2.2 * s * k} r={.9 * s * k} fill="#fff" />
    </>
  )
  const eyes = (k = 1, cls = '') => <g className={cls}><g className="eyes" style={{ animationDelay: delay }}>{eye(x - dx, y, k)}{eye(x + dx, y, k)}</g></g>
  const cheeks = (
    <>
      <ellipse cx={x - 15 * s} cy={y + 7 * s} rx={4.4 * s} ry={2.7 * s} fill={CHEEK} opacity=".75" />
      <ellipse cx={x + 15 * s} cy={y + 7 * s} rx={4.4 * s} ry={2.7 * s} fill={CHEEK} opacity=".75" />
    </>
  )
  switch (st) {
    case 'idle': return <>{cheeks}{ln(`M${x - dx - 4.5 * s},${y} Q${x - dx},${y + 4.5 * s} ${x - dx + 4.5 * s},${y}`)}{ln(`M${x + dx - 4.5 * s},${y} Q${x + dx},${y + 4.5 * s} ${x + dx + 4.5 * s},${y}`)}{ln(`M${x - 2.5 * s},${m} Q${x},${m + 2.5 * s} ${x + 2.5 * s},${m}`)}</>
    case 'thinking': return <>{cheeks}{eyes(1, 'look')}{ln(`M${x + dx - 4.5 * s},${y - 10 * s} Q${x + dx},${y - 13 * s} ${x + dx + 4.5 * s},${y - 10 * s}`)}<circle cx={x + 3 * s} cy={m} r={1.8 * s} fill="none" stroke={DARK} strokeWidth={1.8 * s} /></>
    case 'working': return <>{cheeks}{eyes(.9)}{ln(`M${x - dx - 5 * s},${y - 9 * s} L${x - dx + 4 * s},${y - 6.5 * s}`)}{ln(`M${x + dx + 5 * s},${y - 9 * s} L${x + dx - 4 * s},${y - 6.5 * s}`)}<path d={`M${x - 3.5 * s},${m - .5 * s} Q${x},${m + 4.5 * s} ${x + 3.5 * s},${m - .5 * s} Z`} fill={DARK} /></>
    case 'waiting': return <>{cheeks}{eyes(1.2)}<circle cx={x - dx + 3.4 * s} cy={y - 4.4 * s} r={1.1 * s} fill="#fff" /><circle cx={x + dx + 3.4 * s} cy={y - 4.4 * s} r={1.1 * s} fill="#fff" /><ellipse cx={x} cy={m + .6 * s} rx={2.6 * s} ry={3.2 * s} fill={DARK} /></>
  }
}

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
function Oar({ side, b }: { side: 'L' | 'R'; b: Blade }) {
  const L = side === 'L', hx = L ? 54 : 66, bx = L ? 6 : 114, ang = L ? 7.4 : -7.4
  return (
    <g className={`oar${side}`}>
      <line x1={hx} y1="61" x2={L ? 3 : 117} y2="67.6" stroke="#B98A55" strokeWidth="1.6" strokeLinecap="round" />
      <g className="blade"><g transform={`rotate(${ang} ${bx} 67.2)`}>
        <ellipse cx={bx} cy="67.2" rx="7" ry="3" fill={COLORS[b.base]} stroke="var(--edge)" strokeWidth=".6" />
        <ellipse cx={L ? bx - 4.6 : bx + 4.6} cy="67.2" rx="2" ry="2.4" fill={COLORS[b.accent]} />
      </g></g>
      <circle cx={hx} cy="61" r="3.3" fill={MOCHI} stroke="var(--edge)" strokeWidth=".7" />
    </g>
  )
}

const WAVES = [69, 75, 81, 87, 93, 99, 105]

/** Bean rower avatar. 'scene' is the full 120x100 stage with effects; 'avatar' is just the bean in a circle crop with a status ring. Frozen unless `live`. */
export function BeanRower({ agent, status, size, mode = 'avatar', fx = true, live, ring = true }: {
  agent: { id?: string; name?: string }
  status: AgentStatus
  size: number
  mode?: 'scene' | 'avatar'
  /** scene: draw sky, water and overlay effects (false = bare boat + rower, transparent) */
  fx?: boolean
  /** scene: animate; avatars are always frozen (only the in-chat presence moves) */
  live?: boolean
  /** avatar mode: show the status ring */
  ring?: boolean
}) {
  const uid = useId()
  const k = `k${uid}`, h = `h${uid}`, bd = `bd${uid}`
  const b = deriveBlade(agent.id ?? agent.name ?? 'bot')
  const delay = useRef(`${(-Math.random() * 4).toFixed(2)}s`).current
  const mini = mode === 'avatar', still = !live
  const bean = (
  <g className="body">
    <g clipPath={`url(#${bd})`}>
      <rect x="40" y="25" width="40" height="46" fill={MOCHI} /><rect x="40" y="56" width="40" height="15" fill={COLORS[b.base]} />
      <Pattern p={b.pattern} accent={COLORS[b.accent]} x={43} y={56} w={34} h={13} />
    </g>
    <ellipse className="edge" cx="60" cy="48" rx="17" ry="21" strokeWidth=".9" />
    <path d="M45,36 Q45,23.5 60,23.5 Q75,23.5 75,36 Z" fill={COLORS[b.base]} stroke="var(--edge)" strokeWidth=".7" />
    <rect x="45" y="32.6" width="30" height="2.8" fill={COLORS[b.accent]} />
    <ellipse cx="60" cy="36.2" rx="17.5" ry="2.6" fill={COLORS[b.base]} stroke="var(--edge)" strokeWidth=".7" />
    <circle cx="60" cy="23.8" r="1.8" fill={COLORS[b.accent]} />
    <Face st={status} x={60} y={45} s={.78} delay={delay} />
  </g>
  )
  const label = `${agent.name ?? 'Bot'}, ${CALLS[status]}`
  if (mini) {
    // avatar: just the bean (body, suit, cap, face), cropped tight
    return (
      <div className="av" style={{ '--s': `${size}px` } as CSSProperties} data-status={ring ? status : undefined}>
        <svg className={`rower st-${status} mini still`} viewBox="36 21 48 48" role="img" aria-label={label}>
          <defs><clipPath id={bd}><ellipse cx="60" cy="48" rx="17" ry="21" /></clipPath></defs>
          {bean}
        </svg>
      </div>
    )
  }
  return (
    <div className={fx ? 'rower-scene' : undefined} style={{ width: size }}>
    <svg className={`rower st-${status}${still ? ' still' : ''}`} viewBox={fx ? '0 0 120 100' : '0 22 120 54'} role="img" aria-label={label}>
      <defs>
        <clipPath id={k}><rect x="0" y="66" width="120" height="40" /></clipPath>
        <clipPath id={h}><ellipse cx="60" cy="70" rx="26" ry="5.5" /></clipPath>
        <clipPath id={bd}><ellipse cx="60" cy="48" rx="17" ry="21" /></clipPath>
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
        <Oar side="L" b={b} /><Oar side="R" b={b} />
      </g>
      {fx && <g className="fx"><Fx st={status} /></g>}
    </svg>
    </div>
  )
}
