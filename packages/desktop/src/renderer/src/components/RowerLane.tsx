import { useId, useRef, type CSSProperties } from 'react'
import { COLORS, deriveBlade, type Blade } from '../lib/bean'
import { Face, MOCHI, Pattern } from './BeanRower'

export type LaneState = 'working' | 'thinking' | 'waiting' | 'done'

function SOar({ cls, b }: { cls: 'soar' | 'sfar'; b: Blade }) {
  return (
    <g className={cls}>
      <line x1="70" y1="36" x2="80" y2="66" stroke="#B98A55" strokeWidth="1.6" strokeLinecap="round" />
      <g className="sblade">
        <ellipse cx="80.6" cy="66" rx="2.6" ry="6.2" transform="rotate(-18 80.6 66)" fill={COLORS[b.base]} stroke="var(--edge)" strokeWidth=".5" />
        <ellipse cx="81.6" cy="69.5" rx="1.6" ry="2" fill={COLORS[b.accent]} />
      </g>
      {cls === 'soar' && <circle cx="70" cy="36" r="2.6" fill={MOCHI} stroke="var(--edge)" strokeWidth=".6" />}
    </g>
  )
}

function Fx({ st }: { st: LaneState }) {
  switch (st) {
    case 'working': return (
      <>
        <path className="wake" d="M6,49 L-16,45 M6,52 L-16,57" stroke="var(--water-line)" strokeWidth="1.4" strokeLinecap="round" fill="none" />
        <ellipse className="puddle" cx="66" cy="54" rx="4" ry="1.2" fill="none" stroke="var(--water-line)" strokeWidth="1" />
        {[-3, 0, 3].map((dx) => <circle key={dx} className="sdrop" cx="88" cy="53" r="1" fill="#9FD3EA" style={{ '--dx': `${dx}px` } as CSSProperties} />)}
        <path className="sweat" d="M76,14 Q79,18 76,20 Q73,18 76,14 Z" fill="#8FD0F2" stroke="#4A9CC8" strokeWidth=".5" />
      </>
    )
    case 'thinking': return (
      <>
        {[[76, 12, 1.3, 0], [80, 7, 2, .25], [86, 1, 3.4, .5]].map(([x, y, r, d]) => <circle key={x} className="bub ov-bub" cx={x} cy={y} r={r} strokeWidth=".6" style={{ animationDelay: `${d}s` }} />)}
      </>
    )
    case 'waiting': return (
      <>
        <ellipse className="rip" cx="80" cy="55" rx="5" ry="1.5" strokeWidth="1" /><ellipse className="rip r2" cx="80" cy="55" rx="5" ry="1.5" strokeWidth="1" />
        <g className="bang"><circle className="ov-hold" cx="80" cy="4" r="5.5" /><text x="80" y="7.4" fontSize="8.5" fontWeight="800" textAnchor="middle" fill="#fff" fontFamily="system-ui">!</text></g>
      </>
    )
    case 'done': return (
      <>
        {[[48, 6], [84, 2], [92, 18], [40, 20]].map(([x, y], i) => (
          <path key={x} className="spark" d={`M${x},${y - 3} L${x + 1},${y - 1} L${x + 3},${y} L${x + 1},${y + 1} L${x},${y + 3} L${x - 1},${y + 1} L${x - 3},${y} L${x - 1},${y - 1} Z`} fill="#F2C94C" style={{ animationDelay: `${i * .15}s` }} />
        ))}
      </>
    )
  }
}

/** Side-view racing lane for the in-chat presence. `park` = the motion the boat was in before 'waiting', so it stops where it is. */
export function RowerLane({ agent, lane, park }: { agent: { id?: string; name?: string }; lane: LaneState; park: 'working' | 'thinking' | null }) {
  const k = `sb${useId()}`
  const b = deriveBlade(agent.id ?? agent.name ?? 'bot')
  const delay = useRef(`${(-Math.random() * 4).toFixed(2)}s`).current
  return (
    <div className={`lane l-${lane}${lane === 'waiting' ? ` p-${park ?? 'none'}` : ''}`}>
      <div className="ferry">
        <svg className={`rower s-${lane}`} viewBox="0 0 140 72" aria-hidden="true">
          <defs><clipPath id={k}><ellipse cx="64" cy="30" rx="12" ry="15.5" /></clipPath></defs>
          <g className="flip">
            <SOar cls="sfar" b={b} />
            <path d="M4,47 Q70,55 136,44 Q72,60 4,47 Z" fill="#F4F4EF" stroke="var(--edge)" strokeWidth=".7" />
            <path d="M10,49.4 Q70,55.6 130,46.6" fill="none" stroke={COLORS[b.base]} strokeWidth="1.4" />
            <g className="sbody">
              <g clipPath={`url(#${k})`}>
                <rect x="50" y="13" width="30" height="34" fill={MOCHI} /><rect x="50" y="35" width="30" height="12" fill={COLORS[b.base]} />
                <Pattern p={b.pattern} accent={COLORS[b.accent]} x={52} y={35} w={24} h={10} />
              </g>
              <ellipse className="edge" cx="64" cy="30" rx="12" ry="15.5" strokeWidth=".7" />
              <path d="M53.5,22 Q53.5,13 64,13 Q74.5,13 74.5,22 Z" fill={COLORS[b.base]} stroke="var(--edge)" strokeWidth=".5" />
              <rect x="53.5" y="19.6" width="21" height="2" fill={COLORS[b.accent]} />
              <ellipse cx="64" cy="22.2" rx="12.4" ry="1.9" fill={COLORS[b.base]} stroke="var(--edge)" strokeWidth=".5" />
              <Face st={lane === 'done' ? 'idle' : lane} x={64} y={29} s={.55} delay={delay} />
            </g>
            <SOar cls="soar" b={b} />
            <rect x="-20" y="51" width="180" height="24" fill="var(--water)" opacity=".55" />
            <rect x="70.5" y="44" width="3" height="2.4" rx=".6" fill="var(--grip)" />
            <Fx st={lane} />
          </g>
        </svg>
      </div>
    </div>
  )
}
