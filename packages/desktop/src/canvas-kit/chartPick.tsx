// The one hover/keyboard/legend behaviour of a chart, used by the chat widget's Chart and the canvas kit's charts.
// Class names are `<cls>-chart|plot|tip|legend`; each side styles them with its own tokens.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

export interface Mark { name: string; color: string }
export interface TipData { title: string; rows: (Mark & { value: string })[] }
export interface Picked {
  /** The band (bar, line) or slice (pie) under the pointer or the keys. */
  pick: number | null
  /** Legend entries the owner switched off. */
  off: ReadonlySet<number>
  /** Dim a mark of series `s` at band `i`: another band is picked, or another legend entry is pointed at. */
  dim(s: number, i: number): boolean
  /** Dim a whole series (a line), which a picked band leaves alone. */
  dimSeries(s: number): boolean
}

const NONE: ReadonlySet<number> = new Set()

/** The band whose centre is closest to `x`, in viewBox units. */
export function nearestBand(x: number, count: number, bandX: (i: number) => number): number | null {
  let best: number | null = null
  for (let i = 0; i < count; i++) if (best === null || Math.abs(bandX(i) - x) < Math.abs(bandX(best) - x)) best = i
  return best
}
/** Arrow, Home and End over the shown bands. null: the key is not one of them. */
export function stepPick(key: string, pick: number | null, shown: number[]): number | null {
  if (!shown.length) return null
  if (key === 'Home') return shown[0]!
  if (key === 'End') return shown[shown.length - 1]!
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null
  const at = pick === null ? -1 : shown.indexOf(pick)
  if (at < 0) return key === 'ArrowRight' ? shown[0]! : shown[shown.length - 1]!
  return shown[Math.max(0, Math.min(shown.length - 1, at + (key === 'ArrowRight' ? 1 : -1)))]!
}
/** Switch a legend entry off or on; the last shown one stays. */
export function toggleOff(off: ReadonlySet<number>, k: number, total: number): ReadonlySet<number> {
  const next = new Set(off)
  if (next.has(k)) next.delete(k)
  else if (total - next.size > 1) next.add(k)
  return next
}

export function PickChart({ cls, label, width, height, count, bandX, slices, legend, tip, children }: {
  cls: string; label: string; width: number; height: number
  /** How many bands (or slices). */
  count: number
  /** Where band `i` sits, in viewBox units (bars and lines; a slice is where its tooltip goes). */
  bandX(i: number): number
  /** A pie: the legend and the pointer work per slice (marks carry data-i), not per series and x band. */
  slices?: boolean
  legend: Mark[]
  tip(i: number, off: ReadonlySet<number>): TipData
  children(p: Picked): ReactNode
}) {
  const [rawPick, setPick] = useState<number | null>(null)
  const [rawOff, setOff] = useState<ReadonlySet<number>>(NONE)
  const [hot, setHot] = useState<number | null>(null)
  const fig = useRef<HTMLElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const off = legend.length && legend.every((_, k) => rawOff.has(k)) ? NONE : rawOff // new data can leave nothing shown
  const pick = rawPick !== null && rawPick < count && !(slices && off.has(rawPick)) ? rawPick : null
  const lit = hot !== null && hot < legend.length && !off.has(hot) ? hot : null
  const picked: Picked = {
    pick, off,
    dim: (s, i) => (pick !== null && i !== pick) || (lit !== null && (slices ? i : s) !== lit),
    dimSeries: (s) => lit !== null && s !== lit,
  }
  const data = pick === null ? null : tip(pick, off)

  const point = (e: PointerEvent<SVGSVGElement>) => {
    if (slices) {
      const i = (e.target as Element).closest('[data-i]')?.getAttribute('data-i')
      return setPick(i === null || i === undefined ? null : Number(i))
    }
    const r = e.currentTarget.getBoundingClientRect()
    if (r.width) setPick(nearestBand(((e.clientX - r.left) * width) / r.width, count, bandX))
  }
  const key = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const next = e.key === 'Escape' ? null : stepPick(e.key, pick, Array.from({ length: count }, (_, i) => i).filter((i) => !(slices && off.has(i))))
    if (next === null && (e.key !== 'Escape' || pick === null)) return
    e.preventDefault(); e.stopPropagation()
    setPick(next)
  }
  // a tap leaves the card up; a press anywhere else puts it away
  useEffect(() => {
    if (pick === null) return
    const out = (e: Event) => { if (!fig.current?.contains(e.target as Node)) setPick(null) }
    document.addEventListener('pointerdown', out, true)
    return () => document.removeEventListener('pointerdown', out, true)
  }, [pick === null])
  // beside the band, on its left once past 60% of the plot, never outside the figure
  useLayoutEffect(() => {
    const el = tipRef.current, box = fig.current
    if (!el || !box) return
    if (pick === null) { el.classList.remove('on'); el.style.transform = ''; return } // left where it was, it could stick out of a card made narrower
    const w = box.clientWidth, svg = box.querySelector('svg')!
    const x = (bandX(pick) / width) * svg.getBoundingClientRect().width
    const left = Math.max(0, Math.min(w - el.offsetWidth, x > w * 0.6 ? x - 12 - el.offsetWidth : x + 12))
    const fresh = !el.classList.contains('on')
    if (fresh) el.style.transition = 'none' // appear in place; only a move between bands slides
    el.style.transform = `translate(${Math.round(left)}px, 4px)`
    if (fresh) { void el.offsetWidth; el.style.transition = ''; el.classList.add('on') }
  })

  return (
    <figure className={`${cls}-chart`} ref={fig} tabIndex={0} role="group" aria-label={label} onKeyDown={key}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPick(null) }}>
      <div className={`${cls}-plot`}>
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} onPointerMove={point} onPointerDown={point}
          onPointerLeave={(e) => { if (e.pointerType !== 'touch') setPick(null) }}>{children(picked)}</svg>
        <div className={`${cls}-tip`} ref={tipRef} role="status" aria-live="polite" aria-atomic="true">
          {data && <>
            <div className={`${cls}-tip-title`}>{data.title}</div>
            {data.rows.map((r, k) => <div key={k} className={`${cls}-tip-row`}><i style={{ background: r.color }} /><span>{r.name}</span><b>{r.value}</b></div>)}
          </>}
        </div>
      </div>
      {legend.length > 0 && (
        <figcaption className={`${cls}-legend`}>
          {legend.map((l, k) => (
            <button type="button" key={k} aria-pressed={!off.has(k)}
              onClick={() => setOff(toggleOff(off, k, legend.length))}
              onPointerEnter={(e) => { if (e.pointerType !== 'touch') setHot(k) }} onPointerLeave={() => setHot(null)}
              onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) setHot(k) }} onBlur={() => setHot(null)}>
              <i style={{ background: off.has(k) ? 'transparent' : l.color, borderColor: l.color }} />{l.name}
            </button>
          ))}
        </figcaption>
      )}
    </figure>
  )
}
