import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { SegmentedControl } from '../../ui'
import { dayLabel, openUrl } from '../../widgets/kit'
import { clockLabel, conflicts, dayEvents, freeSegments, layout, moveBy, resizeEnd, STEP, wall, windowFor, type DayEv, type GEvent, type Span } from './calgrid'
import { Tip } from '../../ui'
import { t } from '../../../../shared/i18n'
import { dayText } from '../../lib/timeFormat'

const PX = 0.55 // pixels per minute: 33 px an hour, so a working day fits a card
const MIN_H = 14

/** The proposed event while it is still being shaped (review card): dragged and resized on the grid. */
export interface Proposed extends Span { id?: string; title: string; date: string; allDay: boolean }

/** Re-renders each minute so the now line moves. (Not ui.tsx's useNow: widgets stay free of app chrome.) */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])
  return now
}

const span = (s: number, e: number) => `${clockLabel(s)} to ${clockLabel(e)}`
const weekday = (date: string) => dayText(new Date(`${date}T12:00`), { weekday: 'short' })
const dom = (date: string) => new Date(`${date}T12:00`).getDate()

/** Small segmented control (Day / Week): a SegmentedControl keeping the old `{ id, label, title }` options. */
export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; title?: string }[]; onChange(v: T): void; label: string }) {
  return <SegmentedControl label={label} value={value} onChange={onChange} options={options.map((o) => ({ value: o.id, label: o.label }))} />
}

export function CalGrid({ tz, days, events, label, proposed, onMove, highlightId, onPickDay, extra }: {
  tz: string; days: string[]; events: GEvent[]; label: string
  proposed?: Proposed; onMove?(p: { date: string } & Span): void
  highlightId?: string; onPickDay?(date: string): void; extra?: ReactNode
}) {
  const now = useMinute()
  const here = wall(now, tz)
  const [expanded, setExpanded] = useState(false)
  const drag = useRef<{ mode: 'move' | 'size'; y: number; s: number; e: number } | null>(null)
  const cols = days.map((date) => {
    const { allDay, timed } = dayEvents(events, date, tz)
    const mine = proposed && !proposed.allDay && proposed.date === date ? proposed : undefined
    const items: (DayEv & { ghost?: boolean })[] = [...timed, ...(mine ? [{ id: '\0new', title: mine.title, startMin: mine.startMin, endMin: mine.endMin, ghost: true }] : [])]
    const hits = mine ? new Set(conflicts({ id: mine.id, startMin: mine.startMin, endMin: mine.endMin }, timed).map((x) => x.id)) : new Set<string>()
    return { date, allDay, timed, items, pos: layout(items), hits }
  })
  const win = windowFor(cols.flatMap((c) => c.items), expanded)
  const height = (win.to - win.from) * PX
  const hours = Array.from({ length: Math.ceil((win.to - win.from) / 60) }, (_, i) => win.from + i * 60)
  const strip = cols.some((c) => c.allDay.length || (proposed?.allDay && proposed.date === c.date))
  const week = days.length > 1

  const start = (e: PointerEvent<HTMLElement>) => {
    if (!onMove || !proposed) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { mode: (e.target as HTMLElement).dataset.grip ? 'size' : 'move', y: e.clientY, s: proposed.startMin, e: proposed.endMin }
  }
  const go = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d || !proposed) return
    const delta = (e.clientY - d.y) / PX
    onMove?.({ date: proposed.date, ...(d.mode === 'move' ? moveBy(d.s, d.e, delta) : resizeEnd(d.s, d.e, delta)) })
  }
  const key = (e: KeyboardEvent<HTMLElement>) => {
    if (!onMove || !proposed || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault()
    const d = e.key === 'ArrowUp' ? -STEP : STEP
    onMove({ date: proposed.date, ...(e.shiftKey ? resizeEnd(proposed.startMin, proposed.endMin, d) : moveBy(proposed.startMin, proposed.endMin, d)) })
  }

  return (
    <div className={`cg${week ? ' week' : ''}`} role="group" aria-label={label} style={{ '--px': `${PX}px`, '--hr': `${60 * PX}px` } as CSSProperties}>
      <div className="cg-bar">
        {extra}
        <button type="button" className="cg-link" aria-pressed={expanded} onClick={() => setExpanded((x) => !x)}>{expanded ? t('Working hours') : t('Show 24 h')}</button>
      </div>
      {week && <div className="cg-cols cg-head" style={{ '--n': days.length } as CSSProperties}>
        <span />
        {cols.map((c) => {
          const today = c.date === here.date
          const body = <><span className="cg-wd">{weekday(c.date)}</span><span className={`cg-dom${today ? ' today' : ''}`}>{dom(c.date)}</span></>
          return week && onPickDay
            ? <button key={c.date} type="button" className="cg-day" aria-label={`${dayLabel(c.date)}, show this day`} onClick={() => onPickDay(c.date)}>{body}</button>
            : <div key={c.date} className="cg-day" aria-label={dayLabel(c.date)}>{body}</div>
        })}
      </div>}
      {strip && (
        <div className="cg-cols cg-strip" style={{ '--n': days.length } as CSSProperties}>
          <span className="cg-gutter">{t('all day')}</span>
          {cols.map((c) => (
            <div key={c.date} className="cg-allday">
              {c.allDay.map((e) => <span key={e.id} className="cg-chip" style={e.color ? ({ '--c': e.color } as CSSProperties) : undefined} title={e.title} aria-label={`${e.title}, all day, ${dayLabel(c.date)}`}>{e.title}</span>)}
              {proposed?.allDay && proposed.date === c.date && <span className="cg-chip new" aria-label={`New: ${proposed.title}, all day`}><b>{t('New')}</b> {proposed.title}</span>}
            </div>
          ))}
        </div>
      )}
      <div className="cg-scroll">
        <div className="cg-cols cg-body" style={{ '--n': days.length, height } as CSSProperties}>
          <div className="cg-hours" aria-hidden="true">{hours.map((h) => <span key={h} style={{ top: (h - win.from) * PX }}>{clockLabel(h)}</span>)}</div>
          {cols.map((c) => (
            <div key={c.date} className="cg-col" role="list" aria-label={dayLabel(c.date)}>
              {freeSegments(c.timed, win.from, win.to).map((f) => <div key={f.startMin} className="cg-free" aria-hidden="true" style={{ top: (f.startMin - win.from) * PX, height: (f.endMin - f.startMin) * PX }} />)}
              {c.date === here.date && here.min >= win.from && here.min <= win.to && <div className="cg-now" role="img" aria-label={`Now, ${clockLabel(here.min)}`} style={{ top: (here.min - win.from) * PX }} />}
              {c.items.map((it, i) => {
                const p = c.pos[i]!
                const st: CSSProperties = { top: (it.startMin - win.from) * PX, height: Math.max((it.endMin - it.startMin) * PX, MIN_H), left: `${(p.col / p.cols) * 100}%`, width: `calc(${100 / p.cols}% - 2px)` }
                const src = events.find((e) => e.id === it.id)
                if (it.color) (st as Record<string, string>)['--c'] = it.color
                const sub = src?.location ? ` · ${src.location}` : ''
                if ('ghost' in it && it.ghost && proposed) {
                  const bad = c.hits.size > 0
                  return (
                    <div key="new" role="listitem" className={`cg-ev new${bad ? ' bad' : ''}${onMove ? ' drag' : ''}`} style={st} tabIndex={0} aria-roledescription={onMove ? 'movable event' : undefined}
                      aria-label={`New event: ${proposed.title || 'untitled'}, ${span(it.startMin, it.endMin)}${bad ? ', overlaps another event' : ''}${onMove ? '. Up and down arrows move it by 15 minutes, shift with arrows changes its length.' : ''}`}
                      onPointerDown={start} onPointerMove={go} onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }} onKeyDown={key}>
                      <span className="cg-new">{t('New')}</span> <span className="cg-t">{proposed.title || t('Untitled')}</span>
                      {onMove && <span className="cg-grip" data-grip="1" aria-hidden="true" />}
                    </div>
                  )
                }
                return (
                  <Tip key={`${it.id}-${i}`} label={`${it.title} ${clockLabel(it.startMin)}-${clockLabel(it.endMin)}${sub}`}><button type="button" role="listitem" className={`cg-ev${c.hits.has(it.id) ? ' hit' : ''}${it.id === highlightId ? ' hi' : ''}`} style={st}
                    aria-label={`${it.title}, ${span(it.startMin, it.endMin)}, ${dayLabel(c.date)}${src?.calendar ? `, ${src.calendar} calendar` : ''}${sub}${c.hits.has(it.id) ? ', overlaps the new event' : ''}`}
                     onClick={() => openUrl(it.url)}>
                    <span className="cg-t">{it.title}</span>
                  </button></Tip>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="cg-legend" aria-hidden="true"><span className="cg-key free" /> {t('Free')}</div>
    </div>
  )
}
