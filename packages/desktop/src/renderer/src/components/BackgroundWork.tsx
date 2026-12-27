import { useEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import { countsOf, kindName, newestOf, waitingLine, type WorkItem, type WorkKind } from '../lib/backgroundWork'
import { askConfirm, Button, Popover, Tip, useNow } from '../ui'
import { Icon, type IconName } from './icons'
import { elapsed } from './Workers'
import './backgroundwork.css'

const ICON: Record<WorkKind, IconName> = { agent: 'asterisk', command: 'terminal', monitor: 'eye', workflow: 'redo', task: 'tasks' }
/** A stop that was taken but ended nothing by then is reported as one that did not work. */
export const STOP_WAIT_MS = 10_000

type Stop = 'stopping' | 'failed'
/** Stops in flight, by item. One is over when its item leaves the list, never when the request is answered: "Stopping" stays until the work has really ended. */
function useStops(items: readonly WorkItem[], onStop: (id: string) => Promise<unknown>) {
  const [state, setState] = useState<Record<string, Stop>>({})
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const live = useRef(items)
  live.current = items
  const ids = items.map((i) => i.id).join('\n')
  useEffect(() => {
    const on = new Set(live.current.map((i) => i.id))
    for (const [id, tm] of timers.current) if (!on.has(id)) { clearTimeout(tm); timers.current.delete(id) }
    setState((s) => (Object.keys(s).every((id) => on.has(id)) ? s : Object.fromEntries(Object.entries(s).filter(([id]) => on.has(id)))))
  }, [ids])
  useEffect(() => () => { for (const tm of timers.current.values()) clearTimeout(tm) }, [])
  const mark = (id: string, v: Stop) => { if (live.current.some((i) => i.id === id)) setState((s) => ({ ...s, [id]: v })) }
  const stop = (id: string) => {
    const failed = () => { clearTimeout(timers.current.get(id)); timers.current.delete(id); mark(id, 'failed') }
    clearTimeout(timers.current.get(id))
    mark(id, 'stopping')
    timers.current.set(id, setTimeout(failed, STOP_WAIT_MS))
    onStop(id).catch(failed)
  }
  return { state, stop, running: () => live.current }
}

/** Said to a screen reader once the counts have held still for a moment, so eight subagents starting are one sentence and a ticking clock none. */
function useSettled(text: string, ms = 800): string {
  const [said, setSaid] = useState('')
  useEffect(() => { const tm = setTimeout(() => setSaid(text), text ? ms : 0); return () => clearTimeout(tm) }, [text, ms])
  return said
}

export interface BackgroundWorkProps {
  items: readonly WorkItem[]
  /** Rejects when the work could not be stopped. */
  onStop: (id: string) => Promise<unknown>
  onOpen?: (item: WorkItem) => void
  /** Bring its place in the transcript into view. */
  onShow?: (item: WorkItem) => void
  /** The end of its output, for the log switch in Details. */
  log?: (item: WorkItem) => Promise<string>
}

/**
 * One quiet line above a message box: what the chat is waiting on, with Details (the list, each with its own Stop) and Stop (all of it). Draws nothing when nothing runs.
 * Each plugin feeds it its own items; the row knows nothing about where they come from.
 */
export function BackgroundWork({ items, onStop, onOpen, onShow, log }: BackgroundWorkProps) {
  const [open, setOpen] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  const home = useRef<HTMLDivElement>(null)
  const inside = useRef(false)
  const { state, stop, running } = useStops(items, onStop)
  const line = waitingLine(items)
  const said = useSettled(line)
  const n = items.length
  const list = useRef<HTMLDivElement>(null)
  const ids = items.map((i) => i.id).join('\n')
  useEffect(() => { if (inside.current && document.activeElement === document.body) list.current?.focus({ preventScroll: true }) }, [ids]) // an item ended under the keyboard: stay in the list
  useEffect(() => {
    if (n) return
    setOpen(false)
    if (inside.current) home.current?.focus({ preventScroll: true }) // the focused button went with the row: keep the keyboard's place, just before the message box
    inside.current = false
  }, [n])
  const newest = newestOf(items)
  const failed = items.filter((i) => state[i.id] === 'failed')
  const can = items.filter((i) => !i.fixed)
  const left = can.filter((i) => state[i.id] !== 'stopping')
  const ending = can.length > 0 && !left.length
  const stopAll = async () => {
    if (!left.length) return
    const ids = left.map((i) => i.id)
    if (ids.length > 1 && !(await askConfirm({ title: t('Stop {what}?', { what: countsOf(left) }), body: t('Only this background work stops. The chat stays open.'), confirmLabel: t('Stop {n}', { n: ids.length }), danger: true }))) return
    const on = new Set(running().map((i) => i.id)) // some may have ended while the question was up; what began since was not asked about
    for (const id of ids) if (on.has(id)) stop(id)
  }
  return (
    <div ref={home} className={n ? 'bgwork' : 'bgwork off'} {...(n ? { role: 'group', 'aria-label': t('Background work') } : {})} tabIndex={-1} onFocus={(e) => { inside.current = e.target !== e.currentTarget }} onBlur={() => { inside.current = false }}>
      <span className="sr-only" role="status" data-testid="bgwork-status">{said}</span>
      {n > 0 && (
        <div ref={row} className="bgwork-row" data-testid="bgwork-row" data-gutter>
          <span className="spinner sm" aria-hidden="true" />
          <span className="bgwork-what tnum" aria-hidden="true" data-testid="bgwork-what">{line}</span>
          {failed.length
            ? <span className="bgwork-now failed" role="alert" data-testid="bgwork-failed">{failed.length === 1 ? t('Could not stop {name}', { name: failed[0]!.label }) : t('Could not stop {what}', { what: countsOf(failed) })}</span>
            : <span className="bgwork-now" data-testid="bgwork-now">{newest?.label}</span>}
          <Button variant="ghost" size="sm" className="bgwork-more" data-testid="bgwork-details" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{t('Details')}</Button>
          <Button variant="ghost" size="sm" className="bgwork-stop" data-testid="bgwork-stop" aria-label={ending ? t('Stopping') : t('Stop all background work')} aria-disabled={ending || undefined} disabled={!can.length} onClick={() => void stopAll()}>{ending ? t('Stopping') : t('Stop')}</Button>
        </div>
      )}
      {open && n > 0 && (
        <Popover ref={list} anchor={row} side="top" sameWidth onClose={() => setOpen(false)} role="dialog" label={t('Background work')} className="bgwork-list">
          <List items={items} state={state} onStop={stop} onOpen={onOpen && ((i) => { setOpen(false); onOpen(i) })} onShow={onShow && ((i) => { setOpen(false); onShow(i) })} log={log} />
        </Popover>
      )}
    </div>
  )
}

function List({ items, state, onStop, onOpen, onShow, log }: Omit<BackgroundWorkProps, 'onStop'> & { state: Record<string, Stop>; onStop: (id: string) => void }) {
  const now = useNow(1000, items.some((i) => i.startedAt))
  const [shown, setShown] = useState<{ id: string; text: string } | null>(null)
  const toggle = (i: WorkItem) => {
    if (shown?.id === i.id) return setShown(null)
    log?.(i).then((text) => setShown({ id: i.id, text: text || t('No output yet') }), () => setShown({ id: i.id, text: t('Could not read the output') }))
  }
  return (
    <ul>
      {items.map((i) => {
        const st = state[i.id]
        return (
          <li key={i.id} data-testid="bgwork-item" data-kind={i.kind}>
            <div className="bgwork-item">
              <Icon name={ICON[i.kind]} size={14} />
              {i.opens && onOpen
                ? <Tip label={i.label} whenCut><Button variant="ghost" size="sm" className="bgwork-name" data-testid="bgwork-open" onClick={() => onOpen(i)}>{i.label}</Button></Tip>
                : <Tip label={i.label} whenCut><span className="bgwork-name truncate">{i.label}</span></Tip>}
              {st === 'failed' && <span className="bgwork-bad">{t('Could not stop')}</span>}
              <span className="bgwork-kind">{kindName(i.kind)}</span>
              {i.note && <span className="bgwork-note truncate">{i.note}</span>}
              {i.startedAt !== undefined && <span className="bgwork-time tnum">{elapsed(i.startedAt, now)}</span>}
              {i.shows && onShow && <Button variant="ghost" size="sm" icon="chat" tip={t('Show in transcript')} aria-label={t('Show {name} in the transcript', { name: i.label })} data-testid="bgwork-show" onClick={() => onShow(i)} />}
              {log && <Button variant="ghost" size="sm" className="bgwork-act" aria-expanded={shown?.id === i.id} onClick={() => toggle(i)}>{t('Log')}</Button>}
              {!i.fixed && <Button variant="ghost" size="sm" className="bgwork-act" data-testid="bgwork-item-stop" aria-label={t('Stop {name}', { name: i.label })} aria-disabled={st === 'stopping' || undefined} onClick={() => { if (st !== 'stopping') onStop(i.id) }}>{st === 'stopping' ? t('Stopping') : t('Stop')}</Button>}
            </div>
            {shown?.id === i.id && <pre className="bgwork-log">{shown.text}</pre>}
          </li>
        )
      })}
    </ul>
  )
}
