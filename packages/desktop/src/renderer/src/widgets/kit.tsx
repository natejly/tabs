import { errText } from '../api'
import type { WidgetState } from '@boathouse/protocol'
import { isWidgetUrl } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from '../components/icons'
import { Button } from '../ui'
import { t, localeTag } from '../../../shared/i18n'
import { clock, dayText } from '../lib/timeFormat'

export interface WidgetProps {
  data: any
  state: WidgetState
  note?: string
  createdAt: number
  /** Posts to the action route; shows busy and errors in the frame. Never throws. */
  act(action: string, input?: Record<string, unknown>, opts?: ActOpts): Promise<boolean>
}
/** `quiet`: a background call (autosave). It does not show busy (which would disable the card while typing); a failure goes to `onError`. */
export interface ActOpts { quiet?: boolean; onError?(msg: string): void }

/** What a plugin's editable approval preview (see `reviews` in widgets/registry.ts) receives. */
export interface ReviewProps {
  data: any
  /** The owner can still edit (the approval is pending). */
  pending: boolean
  /** Fields the owner changed ({} = none). The approval card sends them with Approve. */
  onEdits(edits: Record<string, unknown>): void
}

// ---- pure logic (tested without a DOM) ----
export const CONFIRM_MS = 4000
export interface Armed { armedAt?: number }
/** Two-step buttons: the first activation arms (label becomes "Archive?") for 4 s, the second fires. */
export function confirmStep(s: Armed, now: number): { state: Armed; fire: boolean } {
  return s.armedAt !== undefined && now - s.armedAt < CONFIRM_MS ? { state: {}, fire: true } : { state: { armedAt: now }, fire: false }
}

/** One in-flight action at a time: a second activation while busy is ignored. */
export function createActor(post: (action: string, input?: Record<string, unknown>) => Promise<unknown>, on: { busy(b: boolean): void; error(msg: string | null): void }) {
  let busy = false
  return async (action: string, input?: Record<string, unknown>, opts?: ActOpts): Promise<boolean> => {
    if (busy) return false
    busy = true
    if (!opts?.quiet) { on.busy(true); on.error(null) }
    try { await post(action, input); return true } catch (e) {
      const m = errText(e)
      if (opts?.quiet) opts.onError?.(m); else on.error(m)
      return false
    } finally { busy = false; if (!opts?.quiet) on.busy(false) }
  }
}

/** "9:00 - 9:30", "All day", or just the start. Times in the owner's zone (the system zone). */
export function timeRange(start: string, end: string, allDay: boolean): string {
  if (allDay) return 'All day'
  const f = (s: string) => clock(new Date(s), { hour: 'numeric', minute: '2-digit' })
  return Number.isNaN(Date.parse(start)) ? '' : end && !Number.isNaN(Date.parse(end)) ? `${f(start)} – ${f(end)}` : f(start)
}
export const dayLabel = (s: string): string => {
  const d = new Date(/^\d{4}-\d\d-\d\d$/.test(s) ? `${s}T12:00` : s)
  return Number.isNaN(d.getTime()) ? s : dayText(d, { weekday: 'long', month: 'short', day: 'numeric' })
}
export const initial = (s: string): string => ([...s.trim()][0] ?? '?').toUpperCase()

/** Open a link from stored data. Only the allowlisted Google hosts ever reach the main process. */
export function openUrl(url: unknown): void {
  if (isWidgetUrl(url)) void window.desktop.openWidgetUrl(url)
}

// ---- building blocks (tokens only, text nodes only) ----
export function Card({ children, label }: { children: ReactNode; label?: string }) {
  return <div className="wg-card" aria-label={label}>{children}</div>
}
export function Row({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`wg-row ${className}`.trim()}>{children}</div>
}
export function Meta({ children }: { children: ReactNode }) {
  return <span className="wg-meta truncate">{children}</span>
}
export function Chip({ children, tone }: { children: ReactNode; tone?: 'bad' | 'ok' | 'warn' | 'info' }) {
  return <span className={`wg-chip${tone ? ` ${tone}` : ''}`}>{children}</span>
}
export function Avatar({ name }: { name: string }) {
  return <span className="wg-avatar" aria-hidden="true">{initial(name)}</span>
}
export function Actions({ children }: { children: ReactNode }) {
  return <div className="wg-actions">{children}</div>
}
export function ActionButton({ label, onClick, confirm, disabled, primary, title }: { label: string; onClick: () => void; confirm?: boolean; disabled?: boolean; primary?: boolean; title?: string }) {
  const [armed, setArmed] = useState<Armed>({})
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  const press = () => {
    if (!confirm) return onClick()
    const step = confirmStep(armed, Date.now())
    setArmed(step.state)
    clearTimeout(timer.current)
    if (step.fire) return onClick()
    timer.current = setTimeout(() => setArmed({}), CONFIRM_MS)
  }
  return (
    <Button type="button" disabled={disabled} tip={title} onClick={press} size="sm" variant={primary ? 'primary' : undefined} className={armed.armedAt !== undefined ? 'armed' : undefined}>
      {armed.armedAt !== undefined ? `${label}?` : label}
    </Button>
  )
}
export function OpenButton({ url }: { url?: string }) {
  return isWidgetUrl(url) ? <ActionButton label={t('Open')} title={url} onClick={() => openUrl(url)} /> : null
}
export const Done = ({ note }: { note?: string }) => <span className="wg-note"><Icon name="check" size={13} /> {note ?? t('Done')}</span>
