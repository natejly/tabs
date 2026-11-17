import { memo, useId, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { MATE_COLORS, type MateColor } from '@boathouse/protocol'
import { createSim, step, type Mood, type Shape } from './geometry'
import { register, type Cfg } from './ticker'

const INK = '#111116'
const EX = '#FF5A5A'

// The app theme is data-theme on <html> (appearance.ts), not the OS setting.
const themeSubs = new Set<() => void>()
let themeObs: MutationObserver | undefined
const isDark = () => typeof document === 'undefined' || document.documentElement.dataset.theme !== 'light'
const subTheme = (f: () => void) => {
  themeSubs.add(f)
  if (!themeObs && typeof MutationObserver === 'function') { themeObs = new MutationObserver(() => themeSubs.forEach((s) => s())); themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }) }
  return () => { themeSubs.delete(f) }
}

export interface CrewmateProps {
  shape: Shape; color: MateColor | string; mood?: Mood; size?: number
  variant?: 'auto' | 'outline' | 'solid'
  /** Eyes follow the pointer; default on from 32px. */
  track?: boolean
  seed?: number
  /** aria-label, e.g. "Scout, thinking". */
  label?: string
  /** Gentle talk bob (the app's `speaking`). */
  talk?: boolean
  /** Owner photo (data URL): clipped into the body, eyes hidden. */
  photo?: string
  /** Wiggle (waiting) / shake (error) nudge while the Bot needs the owner and its chat is not open; the caller decides. */
  nudge?: boolean
  /** Draw one frame and never animate (no ticker registration). */
  still?: boolean
  /** Thinking dots visible even at tiny sizes (the chat activity row); default follows the size's detail tier. */
  dots?: boolean
  className?: string
}

/** An animated shape-with-eyes character. Renders its SVG once; the shared ticker (ticker.ts) writes d/transform/opacity directly, so a re-render never repaints per frame. */
export const Crewmate = memo(function Crewmate({ shape, color, mood = 'idle', size = 48, variant = 'auto', track, seed = 1, label, talk = false, photo, nudge = false, still = false, dots, className }: CrewmateProps) {
  const dark = useSyncExternalStore(subTheme, isDark, () => true)
  const outline = variant === 'auto' ? dark : variant === 'outline'
  const hex = (MATE_COLORS as Record<string, string>)[color] ?? color
  const cfg = useRef<Cfg>(null as unknown as Cfg)
  cfg.current = { shape, mood, size, track: track ?? size >= 32, talk, outline, photo: !!photo, nudge, dots }
  const first = useMemo(() => { const sim = createSim(seed); const f = step(sim, { shape, mood, size, outline: outline && !photo }, 0.016); return { sim, bodyD: f.bodyD, eyeL: f.eyeL, eyeR: f.eyeR, tf: f.tf, exTf: f.exTf } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const svg = useRef<SVGSVGElement>(null)
  useLayoutEffect(() => (svg.current && !still ? register(svg.current, first.sim, () => cfg.current) : undefined), [first, still])
  const clip = `cm${useId()}`
  const eye = outline || photo ? hex : INK
  return (
    <svg ref={svg} className={className ? `crewmate ${className}` : 'crewmate'} viewBox="-120 -120 240 240" width={size} height={size} role="img" aria-label={label ?? `${shape}, ${mood}`} style={{ display: 'block', overflow: 'visible', flex: 'none' }}>
      <g aria-hidden="true" role="presentation">
        {[0, 1, 2].map((i) => <circle key={i} data-c={`dot${i}`} r="5" fill={hex} opacity="0" />)}
        {[0, 1, 2, 3, 4, 5].map((i) => <circle key={i} data-c={`spark${i}`} r="1" fill={hex} opacity="0" />)}
        {[0, 1].map((i) => <text key={i} data-c={`z${i}`} aria-hidden="true" fill={hex} opacity="0" textAnchor="middle" fontWeight="700" fontFamily="'Space Grotesk', system-ui, sans-serif">z</text>)}
      </g>
      <g data-c="g" transform={first.tf}>
        {photo && <clipPath id={clip}><path data-c="clip" d={first.bodyD} /></clipPath>}
        <path data-c="body" d={first.bodyD} fill={photo ? 'none' : hex} fillRule="evenodd" />
        {photo && <image href={photo} x="-120" y="-120" width="240" height="240" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />}
        <path data-c="tint" fill={EX} opacity="0" fillRule="evenodd" />
        <g data-c="eyes" display={photo ? 'none' : undefined}>
          <path data-c="eyeL" d={first.eyeL} fill={eye} />
          <path data-c="eyeR" d={first.eyeR} fill={eye} />
        </g>
      </g>
      <g data-c="ex" transform={first.exTf} opacity="0" aria-hidden="true">
        <rect x="-4" y="-22" width="8" height="26" rx="4" fill={EX} />
        <circle cx="0" cy="13" r="5" fill={EX} />
      </g>
    </svg>
  )
})
