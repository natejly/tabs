import type { AgentStatus } from '@grokbot/protocol'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/** Emoji on a colored circle with an optional live status ring (defaults to the agent's status). */
export function Avatar({ agent, size = 'md', ring }: {
  agent: { emoji: string; color: string; status?: AgentStatus }
  size?: 'sm' | 'md' | 'lg'
  /** Override the ring state; `false` disables the ring. */
  ring?: AgentStatus | false
}) {
  const r = ring === undefined ? agent.status : ring
  return (
    <span
      className={cx('avatar', size, r && `ring-${r}`)}
      style={{ background: `color-mix(in srgb, ${agent.color || '#888'} 38%, var(--surface-2))` }}
      aria-hidden="true"
    >
      {agent.emoji}
    </span>
  )
}

export function Banner({ kind = 'info', children, onRetry, onDismiss }: {
  kind?: 'error' | 'warn' | 'info'
  children: ReactNode
  onRetry?: () => void
  onDismiss?: () => void
}) {
  return (
    <div className={cx('banner', kind)} role={kind === 'error' ? 'alert' : 'status'}>
      <div className="banner-text">{children}</div>
      {(onRetry || onDismiss) && (
        <div className="banner-actions">
          {onRetry && <button className="btn sm" onClick={onRetry}>Retry</button>}
          {onDismiss && <button className="btn sm ghost icon" onClick={onDismiss} aria-label="Dismiss">✕</button>}
        </div>
      )}
    </div>
  )
}

export function Skeleton({ lines = 3, height }: { lines?: number; height?: number | string }) {
  if (height !== undefined) return <div className="skeleton" style={{ height }} aria-hidden="true" />
  return (
    <div aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <div key={i} className="skeleton-line" />)}
    </div>
  )
}

export function SkeletonList({ rows = 4 }: { rows?: number }) {
  return (
    <div className="list" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="list-item">
          <div className="skeleton" style={{ width: 32, height: 32, borderRadius: '50%' }} />
          <div className="grow"><Skeleton lines={2} /></div>
        </div>
      ))}
    </div>
  )
}

export function EmptyState({ icon, title, description, action }: {
  icon?: ReactNode
  title: string
  description?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon" aria-hidden="true">{icon}</div>}
      <div className="empty-title">{title}</div>
      {description && <div className="empty-desc">{description}</div>}
      {action}
    </div>
  )
}

export function Switch({ checked, onChange, label, disabled }: {
  checked: boolean
  onChange: (v: boolean) => void
  /** Accessible name (also used as aria-label). */
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button" role="switch" className="switch" aria-checked={checked} aria-label={label}
      disabled={disabled} onClick={() => onChange(!checked)}
    />
  )
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>
export const Spinner = ({ label = 'Loading' }: { label?: string }) => <span className="spinner" role="status" aria-label={label} />

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T
  options: { value: T; label: ReactNode }[] | readonly T[]
  onChange: (v: T) => void
  label: string
}) {
  const opts = (options as unknown[]).map((o) => (typeof o === 'string' ? { value: o as T, label: o } : (o as { value: T; label: ReactNode })))
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {opts.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Label + control + hint/error stack. `children` may be a function receiving the control id. */
export function Field({ label, hint, error, children }: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  children: ReactNode | ((id: string) => ReactNode)
}) {
  const id = useId()
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {typeof children === 'function' ? children(id) : children}
      {error ? <div className="error-text" role="alert">{error}</div> : hint ? <div className="hint">{hint}</div> : null}
    </div>
  )
}

const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])'

/** Dialog shell: Esc closes, backdrop click closes, focus moves in, Tab is trapped, focus is restored on close. */
export function Modal({ title, onClose, children, footer, size, label, dismissable = true }: {
  title?: ReactNode
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  size?: 'sm' | 'lg' | 'xl'
  /** aria-label when no visible title. */
  label?: string
  dismissable?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const titleId = useId()

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null
    const el = ref.current
    const first = el?.querySelector<HTMLElement>('[autofocus],input,textarea,select') ?? el?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? el)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissable) { e.stopPropagation(); closeRef.current(); return }
      if (e.key !== 'Tab' || !el) return
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!items.length) { e.preventDefault(); return }
      const a = items[0]
      const z = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus?.() }
  }, [dismissable])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (dismissable && e.target === e.currentTarget) onClose() }}>
      <div
        ref={ref} className={cx('modal', size)} role="dialog" aria-modal="true" tabIndex={-1}
        aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : label}
      >
        {title && (
          <div className="modal-head">
            <h2 id={titleId}>{title}</h2>
            {dismissable && <button className="btn ghost icon sm" onClick={onClose} aria-label="Close">✕</button>}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

/** Returns Date.now(), re-rendering every `intervalMs` (for countdowns / relative times). Pass enabled=false to pause. */
export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(t)
  }, [intervalMs, enabled])
  return now
}
export const useTimer = useNow
