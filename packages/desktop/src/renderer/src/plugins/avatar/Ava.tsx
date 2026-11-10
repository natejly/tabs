import { cleanAvatar, type Agent, type AgentStatus } from '@boathouse/protocol'
import { memo, useEffect, useId, useRef } from 'react'
import { PebbleShape, SHAPES } from '../../components/Pebble'
import { blinkTiming, glanceTiming } from '../../lib/avatarAnim'
import { useAvatarOrbit } from '../../lib/avatarMotion'
import { watchOffscreen } from '../../lib/avatarVisibility'
import { moodLabel, moodStatus, type AvatarMood } from './mood'
import './avatar.css'

type Who = { id?: string; name?: string; color?: string; blade?: string; avatar?: Agent['avatar'] }
const CONFETTI: [number, number, string][] = [[4, 4, '#f6c945'], [22, -8, '#ff6f8f'], [44, -11, '#6cc6ff'], [68, -9, '#7bd88f'], [90, 0, '#f6c945'], [101, 20, '#ff6f8f'], [-2, 26, '#6cc6ff']]
const ln = { fill: 'none', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

/** Marks drawn outside the body in the text color, so they read on any Bot color and any theme. */
function Marks({ mood }: { mood: AvatarMood }) {
  switch (mood) {
    case 'listening': return <g className="mk snd" {...ln}><path d="M99,38 Q105,50 99,62" /><path d="M106,30 Q116,50 106,70" /></g>
    case 'thinking': return <g className="mk dots" fill="currentColor">{[[86, 14, 2.2], [96, 6, 3.2], [108, -2, 4.4]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} style={{ '--i': i } as React.CSSProperties} />)}</g>
    case 'error': return <g className="mk err" style={{ color: 'var(--bad)' }}><path d="M96,0 V15" {...ln} strokeWidth={3.8} /><circle cx="96" cy="23" r="2.6" fill="currentColor" /></g>
    case 'celebrating': return <g className="mk">{CONFETTI.map(([x, y, c], i) => <rect key={i} className="conf" x={x} y={y} width="5" height="3" rx="1" fill={c} style={{ '--i': i } as React.CSSProperties} />)}</g>
    case 'surprised': return <g className="mk burst" {...ln}><path d="M50,-2 V-12 M33,1 L28,-7 M67,1 L72,-7" /></g>
    case 'sleeping': return <g className="mk" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{[[80, 20, 1], [91, 6, 1.3], [104, -8, 1.6]].map(([x, y, s], i) => <g key={i} transform={`translate(${x} ${y}) scale(${s})`}><path className="zz" d="M0,0 h8 l-8,9 h8" style={{ '--i': i } as React.CSSProperties} /></g>)}</g>
    case 'approval': return <g className="mk flag"><path d="M92,34 V2" {...ln} /><path d="M92,2 L111,9 L92,16 Z" fill="var(--warn)" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></g>
    default: return null
  }
}

/** Bot: the Pebble character with a per-mood face, volume shading, a contact shadow and CSS head turns. The pointer turns its head (look-at, drag, spring release, click nod) through `.ava-orbit`; idle motion stays CSS-only (breath/squash, bob, wiggle, mood pop; see avatar.css). */
export const Ava = memo(function Ava({ agent, mood }: { agent: Who; mood: AvatarMood }) {
  const k = `av${useId()}`
  const el = useRef<HTMLDivElement>(null)
  const orbit = useRef<HTMLDivElement>(null)
  const blink = useRef(blinkTiming())
  const glance = useRef(glanceTiming())
  // A mood change replays the entrance pop: the attribute alternates 1/2 so CSS restarts the animation; unset until the first change (no pop on mount).
  const seen = useRef(mood), pop = useRef(0)
  if (seen.current !== mood) { seen.current = mood; pop.current = pop.current === 1 ? 2 : 1 }
  useAvatarOrbit(el, orbit)
  useEffect(() => watchOffscreen(el.current), [])
  const sp = SHAPES[(cleanAvatar(agent.avatar) ?? cleanAvatar({})!).shape]
  const status: AgentStatus = moodStatus(mood)
  return (
    <div ref={el} className="ava" data-mood={mood} data-pop={pop.current || undefined} role="img" aria-label={moodLabel(agent.name ?? 'Bot', mood)} style={{ '--bd': blink.current.delay, '--bp': blink.current.period, '--gd': glance.current.delay, '--gp': glance.current.period } as React.CSSProperties}>
      <div className="ava-shadow" />
      <div className="ava-persp"><div className="ava-orbit" ref={orbit}><div className="ava-body">
        <svg viewBox="-14 -14 128 128" aria-hidden="true">
          <defs>
            <radialGradient id={`${k}v`} cx=".34" cy=".28" r=".85"><stop offset="0" stopColor="#fff" stopOpacity=".3" /><stop offset=".45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".34" /></radialGradient>
            <radialGradient id={`${k}s`}><stop offset="0" stopColor="#fff" stopOpacity=".7" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></radialGradient>
            <linearGradient id={`${k}r`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".6" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient>
            <clipPath id={`${k}c`}><path d={sp} /></clipPath>
          </defs>
          {mood === 'approval' && <circle className="ring" cx="50" cy="50" r="50" fill="none" stroke="var(--warn)" strokeWidth="3" />}
          <PebbleShape agent={agent} status={status} mood={mood} />
          <g clipPath={`url(#${k}c)`}>
            <path d={sp} fill={`url(#${k}v)`} />
            <ellipse cx="33" cy="24" rx="13" ry="7" transform="rotate(-28 33 24)" fill={`url(#${k}s)`} />
            <path d={sp} fill="none" stroke={`url(#${k}r)`} strokeWidth="3" />
          </g>
          <Marks mood={mood} />
        </svg>
      </div></div></div>
    </div>
  )
})
