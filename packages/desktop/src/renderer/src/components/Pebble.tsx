import { cleanAvatar, type AgentStatus, type AvatarExpression, type AvatarShape, type AvatarSpec, type FullAvatar } from '@boathouse/protocol'
import { useEffect, useId, useRef, useState } from 'react'
import { bladeFor, COLORS, CALLS, inkFor, patternInk } from '../lib/bean'
import { BladePattern } from './BladePattern'
import { avatarAnim, blinkTiming, glanceTiming, prefersReducedMotion, useTalkLevel, type AvatarMood } from '../lib/avatarMotion'
import { watchOffscreen } from '../lib/avatarVisibility'
import { AvatarBack, AvatarFront, backgroundG, badgeG, BG_SCALE, hatBackG } from './AvatarParts'

type Who = { id?: string; name?: string; color?: string; blade?: string; avatar?: AvatarSpec }
/** Bots without a stored avatar (and the gallery's bare samples) still get the cute default face. */
const DEFAULT: FullAvatar = cleanAvatar({})!

// Ported from docs/branding/boathouse-icon-abstract.html, option A "Pebble". Every shape is a soft closed outline in the 100 box with the top at y=6 and the sides near x=6/94, so hats, glasses and props fit any of them.
export const SHAPES: Record<AvatarShape, string> = {
  pebble: 'M50,6 C80,6 94,18 94,50 C94,82 80,94 50,94 C20,94 6,82 6,50 C6,18 20,6 50,6 Z',
  round: 'M50,6 C74.3,6 94,25.7 94,50 C94,74.3 74.3,94 50,94 C25.7,94 6,74.3 6,50 C6,25.7 25.7,6 50,6 Z',
  bean: 'M50,6 C72,6 84,16 85,38 C86,50 94,58 94,72 C94,87 78,94 50,94 C22,94 6,87 6,72 C6,58 14,50 15,38 C16,16 28,6 50,6 Z',
  blob: 'M52,6 C82,7 95,24 93,52 C91,81 77,94 47,94 C17,94 5,79 7,48 C9,19 24,5 52,6 Z',
}
const ED = 9.5, EY = 48 // eye offset from center, eye line
const BLUSH = '#ff6f8f'

const pt = (n: number) => n.toFixed(1)
const STAR_EYE = Array.from({ length: 10 }, (_, i) => { const r = i % 2 ? 2.8 : 6.4, a = (i * Math.PI) / 5 - Math.PI / 2; return `${pt(r * Math.cos(a))},${pt(r * Math.sin(a))}` }).join(' ')

type Look = { ink: string; ring: string; hi: string }
const ARC_UP = (cx: number, l: Look) => <path key={cx} d={`M${cx - 4.4},${EY + 1.6} Q${cx},${EY - 3.6} ${cx + 4.4},${EY + 1.6}`} fill="none" stroke={l.ink} strokeWidth={2.6} strokeLinecap="round" />
const ARC_DOWN = (cx: number, l: Look) => <path key={cx} d={`M${cx - 4.4},${EY - 0.6} Q${cx},${EY + 3.6} ${cx + 4.4},${EY - 0.6}`} fill="none" stroke={l.ink} strokeWidth={2.6} strokeLinecap="round" />
/** Tall oval eye with a tiny highlight; `ring` outlines it in the body color so glasses never swallow it. */
const OPEN = (cx: number, l: Look, k = 1) => <g key={cx}><ellipse cx={cx} cy={EY} rx={4.4 * k} ry={5.4 * k} fill={l.ink} stroke={l.ring} strokeWidth={2.2} paintOrder="stroke" /><circle cx={cx + 1.5 * k} cy={EY - 2 * k} r={1.5 * k} fill={l.hi} /></g>
const DOT = (cx: number, cy: number, l: Look, k = 1) => <circle key={cx} cx={cx} cy={cy} r={4.5 * k} fill={l.ink} stroke={l.ring} strokeWidth={2.75} paintOrder="stroke" />
const BROWS = (l: Look, tilt = 1) => <path d={`M${50 - ED - 5},${EY - 8.6 * tilt} L${50 - ED + 3.6},${EY - 6.6} M${50 + ED + 5},${EY - 8.6 * tilt} L${50 + ED - 3.6},${EY - 6.6}`} stroke={l.ink} strokeWidth={2.4} strokeLinecap="round" fill="none" />

type Mouth = 'smile' | 'grin' | 'o' | 'flat' | 'smirk' | 'tiny' | 'side'
function mouth(m: Mouth, l: Look) {
  const st = { fill: 'none', stroke: l.ink, strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  switch (m) {
    case 'smile': return <path d="M45.8,57.6 Q50,61.8 54.2,57.6" {...st} />
    case 'grin': return <g><path d="M43.4,56.4 Q50,68.4 56.6,56.4 Z" fill={l.ink} stroke={l.ink} strokeWidth={1.6} strokeLinejoin="round" /><ellipse cx="50" cy="61" rx="3" ry="1.5" fill="#ff7a9c" /></g>
    case 'o': return <ellipse cx="50" cy="59.4" rx="2.5" ry="3.1" fill={l.ink} />
    case 'flat': return <path d="M46.4,58.6 H53.6" {...st} />
    case 'side': return <path d="M49,58.6 H55.4" {...st} />
    case 'smirk': return <path d="M46,59.4 Q50,60 54.2,56.6" {...st} />
    case 'tiny': return <ellipse cx="50" cy="58.6" rx="1.9" ry="1.5" fill={l.ink} />
  }
}

/** Face for a status. Only idle honors `expr`; thinking, working and waiting keep their status faces since they carry meaning. */
export function face(st: AgentStatus, expr: AvatarExpression, l: Look, happy: boolean, detail: boolean) {
  const L = 50 - ED, R = 50 + ED, m = (k: Mouth) => detail && mouth(k, l)
  switch (st) {
    case 'thinking': return <><g className="look"><g className="sq"><g className="eyes">{DOT(L + 1.6, EY - 1.6, l)}{DOT(R + 1.6, EY - 1.6, l)}</g></g></g>{m('side')}</>
    case 'working': return <><g className="sq"><g className="eyes">{DOT(L, EY, l)}{DOT(R, EY, l)}</g></g>{BROWS(l)}{m('flat')}</>
    case 'waiting': return <><g className="eyes">{OPEN(L, l, 1.3)}{OPEN(R, l, 1.3)}</g>{m('o')}</>
  }
  if (happy) return <><g className="look"><g className="eyes">{ARC_UP(L, l)}{ARC_UP(R, l)}</g></g>{m('smile')}</>
  switch (expr) {
    case 'smile': return <><g className="look"><g className="eyes">{ARC_UP(L, l)}{ARC_UP(R, l)}</g></g>{m('smile')}</>
    case 'grin': return <><g className="look"><g className="eyes">{OPEN(L, l, 0.95)}{OPEN(R, l, 0.95)}</g></g>{m('grin')}</>
    case 'wink': return <><g className="look"><g className="eyes">{OPEN(L, l)}</g>{ARC_UP(R, l)}</g>{m('smile')}</>
    case 'sleepy': return <><g className="look"><g className="eyes">{ARC_DOWN(L, l)}{ARC_DOWN(R, l)}</g></g>{m('tiny')}<path d="M69,34 h6 l-6,7 h6" fill="none" stroke={l.ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" opacity=".7" /></>
    case 'surprised': return <><g className="look"><g className="eyes">{OPEN(L, l, 1.22)}{OPEN(R, l, 1.22)}</g></g>{m('o')}</>
    case 'determined': return <><g className="look"><g className="eyes">{OPEN(L, l, 0.95)}{OPEN(R, l, 0.95)}</g></g>{BROWS(l, 1.15)}{m('smirk')}</>
    case 'starry': return <><g className="look"><g className="eyes">{[L, R].map((cx) => <polygon key={cx} transform={`translate(${cx} ${EY})`} points={STAR_EYE} fill="#f6c945" stroke={l.ink} strokeWidth={1.4} strokeLinejoin="round" />)}</g></g>{m('smile')}</>
    default: return <><g className="look"><g className="eyes">{OPEN(L, l)}{OPEN(R, l)}</g></g>{m('smile')}</>
  }
}

const XEYE = (cx: number, l: Look) => <path key={cx} d={`M${cx - 3.8},${EY - 3.8} L${cx + 3.8},${EY + 3.8} M${cx + 3.8},${EY - 3.8} L${cx - 3.8},${EY + 3.8}`} fill="none" stroke={l.ink} strokeWidth={2.6} strokeLinecap="round" />
const UP = (cx: number, l: Look, k: number) => <g key={cx} transform="translate(0 -2.4)">{OPEN(cx, l, k)}</g>
/** Face for an avatar mood (the presence avatar). Each reads without motion: the shape of the eyes and mouth carries it. Wrapped in `.fc` so CSS can shift the face against the body. */
function moodFace(mood: AvatarMood, l: Look, detail: boolean) {
  const L = 50 - ED, R = 50 + ED, m = (k: Mouth) => detail && mouth(k, l)
  const brow = (a: number, b: number) => <path d={`M${L - 5},${EY - a} L${L + 3.6},${EY - b} M${R + 5},${EY - a} L${R - 3.6},${EY - b}`} stroke={l.ink} strokeWidth={2.4} strokeLinecap="round" fill="none" />
  const st = { fill: 'none', stroke: l.ink, strokeWidth: 2.2, strokeLinecap: 'round' } as const
  let f
  switch (mood) {
    case 'listening': f = <><g className="eyes">{OPEN(L, l, 1.1)}{OPEN(R, l, 1.1)}</g>{m('tiny')}</>; break
    case 'speaking': f = <><g className="eyes">{OPEN(L, l)}{OPEN(R, l)}</g>{detail && <><g className="mo-a">{mouth('smile', l)}</g><g className="mo-b"><ellipse cx="50" cy="59" rx="3.8" ry="3.2" fill={l.ink} /></g></>}</>; break
    case 'error': f = <>{XEYE(L, l)}{XEYE(R, l)}{detail && <path d="M43.5,59.4 Q45.6,56.4 47.7,59.4 T51.9,59.4 T56.1,59.4" {...st} />}</>; break
    case 'celebrating': f = <><g className="eyes">{[L, R].map((cx) => <polygon key={cx} transform={`translate(${cx} ${EY})`} points={STAR_EYE} fill="#f6c945" stroke={l.ink} strokeWidth={1.4} strokeLinejoin="round" />)}</g>{m('grin')}</>; break
    case 'surprised': f = <>{brow(11, 13.4)}<g className="eyes">{OPEN(L, l, 1.35)}{OPEN(R, l, 1.35)}</g>{m('o')}</>; break
    case 'sad': f = <>{brow(6, 10.4)}<g className="eyes">{OPEN(L, l, 0.9)}{OPEN(R, l, 0.9)}</g>{detail && <path d="M45.6,61.8 Q50,57 54.4,61.8" {...st} />}<path className="tear" d={`M${L - 2},${EY + 7} q-2.6,3.6 0,5.4 q2.6,-1.8 0,-5.4 z`} fill="#8fd3ff" stroke={l.ink} strokeWidth={1} /></>; break
    case 'sleeping': f = <><g className="eyes">{ARC_DOWN(L, l)}{ARC_DOWN(R, l)}</g>{m('tiny')}</>; break
    case 'approval': f = <><g className="eyes">{UP(L, l, 1.25)}{UP(R, l, 1.25)}</g>{m('flat')}</>; break
    default: return null
  }
  return <g className="fc">{f}</g>
}

const RING: Record<AgentStatus, string> = { idle: 'none', thinking: 'var(--accent)', working: 'var(--accent)', waiting: 'var(--warn)' }

/** The pebble's 100-unit drawing, for nesting in any SVG: blade-painted body, edge, outfit and face, hat, prop. A photo replaces the drawn character. */
export function PebbleShape({ agent, status, edge, edgeWidth = 1, motion = false, happy = false, detail = true, mood, onDone }: { agent: Who; status: AgentStatus; edge?: string; edgeWidth?: number; motion?: boolean; happy?: boolean; /** Presence-avatar mood: replaces the face (thinking and working keep theirs; idle keeps the Bot's expression) */ mood?: AvatarMood; /** false drops glyph, accessory, outfit, prop, badge, mouth and blush (tiny sizes) */ detail?: boolean; onDone?: () => void }) {
  const k = `pb${useId()}`
  const b = bladeFor(agent)
  const base = COLORS[b.base], ink = inkFor(base), av = cleanAvatar(agent.avatar) ?? DEFAULT
  const shape = SHAPES[av.shape], bg = detail && av.background !== 'none' && !av.photo
  const look: Look = { ink, ring: base, hi: ink.startsWith('#F') ? base : '#fff' }
  const edgeStroke = edge ?? `color-mix(in srgb, ${base} 80%, #000)`
  const char = (
    <>
      <linearGradient id={`${k}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".16" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /></linearGradient>
      <clipPath id={`${k}c`}><path d={shape} /></clipPath>
      {hatBackG(av, ink)}
      <path d={shape} fill={base} />
      {av.photo ? (
        <>
          <image href={av.photo} x="6" y="6" width="88" height="88" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${k}c)`} />
          <path d={shape} fill="none" stroke={RING[status]} strokeWidth="5" opacity={status === 'idle' ? 0 : 0.95} />
          <path d={shape} fill="none" stroke={edgeStroke} strokeWidth={edgeWidth} />
          {detail && badgeG(av.badge)}
        </>
      ) : (
        <>
          {b.pattern !== 'solid' && (
            <>
              <mask id={`${k}m`} maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
                <rect width="100" height="100" fill="#fff" />
                <rect x="22" y="33" width="56" height="34" rx="17" fill="#000" filter={`url(#${k}f)`} />
              </mask>
              <filter id={`${k}f`} x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="2.5" /></filter>
              <g clipPath={`url(#${k}c)`}><g mask={`url(#${k}m)`}><BladePattern pattern={b.pattern} ink={patternInk(base)} /></g></g>
            </>
          )}
          <path d={shape} fill={`url(#${k}g)`} />
          <path d={shape} fill="none" stroke={edgeStroke} strokeWidth={edgeWidth} />
          {detail && <AvatarBack avatar={av} ink={ink} outfitClip={`${k}c`} />}
          {detail && av.blush && <g className="av-blush" fill={BLUSH} opacity=".5"><ellipse cx="30.5" cy="56" rx="5.6" ry="3.4" /><ellipse cx="69.5" cy="56" rx="5.6" ry="3.4" /></g>}
          {(mood && moodFace(mood, look, detail)) || face(status, av.expression, look, happy, detail)}
          <AvatarFront avatar={av} ink={ink} detail={detail} />
        </>
      )}
    </>
  )
  const body = bg ? <><g className="av-bgwrap">{backgroundG(av.background, base, `${k}c`)}</g><g transform={BG_SCALE}>{char}</g></> : char
  return motion ? <g className="pbm" onAnimationEnd={e => { if (e.target === e.currentTarget) onDone?.() }}>{body}</g> : body
}

/** Agent icon: a rounded square painted like the agent's blade, with eyes showing its status. Idle blinks, thinking bobs, working rows, talking pulses with the voice; busy -> idle plays a happy squish. */
export function Pebble({ agent, status, size, talking }: { agent: Who; status: AgentStatus; size: number; talking?: boolean }) {
  const prev = useRef(status)
  const blink = useRef(blinkTiming())
  const glance = useRef(glanceTiming())
  const el = useRef<HTMLDivElement>(null)
  const anim = avatarAnim(status, { talking, reduced: prefersReducedMotion() })
  useTalkLevel(el, anim === 'talk')
  useEffect(() => watchOffscreen(el.current), [])
  const [happy, setHappy] = useState(false)
  useEffect(() => {
    const was = prev.current
    prev.current = status
    setHappy(status === 'idle' && was !== 'idle' && !matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [status])
  return (
    <div ref={el} className="pb" data-status={status} data-anim={anim} data-happy={happy || undefined} style={{ width: size, height: size, '--bd': blink.current.delay, '--bp': blink.current.period, '--gd': glance.current.delay, '--gp': glance.current.period } as React.CSSProperties}>
      <svg viewBox="0 0 100 100" role="img" aria-label={`${agent.name ?? 'Bot'}, ${CALLS[status]}`}>
        <PebbleShape agent={agent} status={status} motion happy={happy} detail={size >= 22} onDone={() => setHappy(false)} />
      </svg>
    </div>
  )
}
