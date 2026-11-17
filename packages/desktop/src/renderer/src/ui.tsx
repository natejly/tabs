import type { AgentStatus, AvatarSpec } from '@boathouse/protocol'
import { BotCrewmate } from './components/crewmate/BotCrewmate'
import { cloneElement, type CSSProperties, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './components/icons'
import { avatarAnim, blinkTiming, prefersReducedMotion, useSpeaking, useTalkLevel } from './lib/avatarMotion'
import { errText } from './api'

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

const AVATAR_PX = { sm: 28, md: 40, xl: 96 }

/** The Boathouse mark (outline pebble); currentColor. With a status it moves like the Pebble: idle blinks, thinking bobs, working drives, waiting holds with a ripple, talking pulses. */
export function BoathouseMark({ size = 30, status = 'idle', motion, talking }: { size?: number; status?: AgentStatus; motion?: 'launch' | 'dip'; talking?: boolean }) {
  const blink = useRef(blinkTiming())
  const el = useRef<HTMLSpanElement>(null)
  const anim = motion ? 'none' : avatarAnim(status, { talking, reduced: prefersReducedMotion() })
  useTalkLevel(el, anim === 'talk')
  return (
    <span ref={el} className="bhm" data-status={status} data-motion={motion} data-anim={anim} style={{ width: size, height: size, '--bd': blink.current.delay, '--bp': blink.current.period } as CSSProperties}>
      <svg viewBox="0 0 100 100" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="7" aria-hidden="true">
        <g className="bhm-body">
          <path d="M50,10 C82,10 90,18 90,50 C90,82 82,90 50,90 C18,90 10,82 10,50 C10,18 18,10 50,10 Z" />
          <path className="bhm-eyes" d="M33 47q5-5 10 0M57 47q5-5 10 0" strokeLinecap="round" />
        </g>
      </svg>
    </span>
  )
}

const WAVE = 'M-40 8 q10 -5 20 0' + ' t20 0'.repeat(11)

/** The mark gliding on water: slow bob, drifting wave lines, one lazy ripple. Empty states and the welcome tour. */
export const MarkOnWater = ({ size = 64 }: { size?: number }) => (
  <span className="mow" style={{ width: size * 1.7, height: size * 1.25 }} aria-hidden="true">
    <span className="mow-bob"><BoathouseMark size={size} /></span>
    <svg className="mow-water" viewBox="0 0 170 20" width={size * 1.7} height={(size * 1.7 * 20) / 170} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path className="mow-wave" d={WAVE} />
      <ellipse className="mow-ripple" cx="85" cy="11" rx="46" ry="4" />
    </svg>
  </span>
)

/** Bot icon: its Crewmate (shape and color from the avatar or the id; the main Bot is the lavender squircle). Talking bobs while the voice call plays its reply. */
export function Avatar({ agent, size = 'sm' }: {
  agent: { id?: string; name?: string; color?: string; status?: AgentStatus; isMain?: boolean; blade?: string; avatar?: AvatarSpec }
  size?: keyof typeof AVATAR_PX | number
}) {
  const px = typeof size === 'number' ? size : AVATAR_PX[size]
  const talking = useSpeaking(agent.id)
  return <BotCrewmate agent={agent} size={px} mood={talking ? 'speaking' : undefined} />
}

/** Pane identity, centred at the top, ~28px: the Bot's Crewmate wearing its live mood and the chat's name (the Bot for its Main chat, the thread title for a side thread). Draggable, no handlers. */
export function ChatIdentity({ agent, status, label, onOpen, open }: { agent: Parameters<typeof Avatar>[0]['agent']; /** This thread's state; defaults to the Bot's. */ status?: AgentStatus; /** The chat's name; defaults to the Bot's. */ label?: string; /** Makes the pill a button that opens the chat's menu. */ onOpen?(rect: DOMRect): void; open?: boolean }) {
  const s = status ?? agent.status ?? 'idle'
  const name = label || agent.name
  const body = (<><Avatar agent={{ ...agent, status: s }} size={24} /><span className="chat-id-name truncate">{name}</span></>)
  const title = name === agent.name ? name : `${agent.name}: ${name}`
  if (onOpen) return <button type="button" className="chat-id" data-testid="chat-identity" aria-label={name} aria-haspopup="menu" aria-expanded={!!open} title={title} onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())}>{body}</button>
  return <div className="chat-id" data-testid="chat-identity" role="group" aria-label={name} title={title}>{body}</div>
}

/** iPhone-folder style crew icon: frosted squircle with a 2x2 (up to 4) or 3x3 (5+, first 9) grid of member avatars; no members falls back to the folder icon. */
export function CrewAvatar({ members, size = 32 }: { members: Parameters<typeof Avatar>[0]['agent'][]; size?: number }) {
  const n = Math.min(members.length, 9), cols = n > 4 ? 3 : 2, pad = size * 0.14, gap = size * 0.06, cell = (size - 2 * pad - (cols - 1) * gap) / cols
  return (
    <span className="crew-ava" style={{ width: size, height: size, borderRadius: size * 0.24, padding: pad, gap, gridTemplateColumns: `repeat(${cols}, ${cell}px)`, gridAutoRows: `${cell}px` }} aria-hidden="true">
      {n ? members.slice(0, 9).map((m, i) => <Avatar key={m.id ?? i} agent={m} size={cell} />) : <Icon name="folder" size={size * 0.5} />}
    </span>
  )
}

/**
 * Inline notice for an error, warning or info message, with optional Retry and Dismiss actions. Errors are announced as alerts.
 * @example
 * <Banner kind="error" onRetry={load}>{error}</Banner>
 */
export function Banner({ kind = 'info', children, onRetry, onDismiss, retryLabel = 'Retry', busy, className }: {
  kind?: 'error' | 'warn' | 'info'
  retryLabel?: string
  busy?: boolean
  className?: string
  children: ReactNode
  onRetry?: () => void
  onDismiss?: () => void
}) {
  return (
    <div className={cx('banner', kind, className)} role={kind === 'error' ? 'alert' : 'status'}>
      <div className="banner-text">{kind === 'error' && typeof children === 'string' ? errText(children) : children}</div>
      {(onRetry || onDismiss) && (
        <div className="banner-actions">
          {onRetry && <button className="btn sm" onClick={onRetry} disabled={busy} aria-busy={busy}>{retryLabel}</button>}
          {onDismiss && <Tip label="Dismiss"><button className="btn sm ghost icon" onClick={onDismiss} aria-label="Dismiss"><Icon name="x" size={14} /></button></Tip>}
        </div>
      )}
    </div>
  )
}

/**
 * Loading placeholder: text lines, or one block when `height` is given.
 * @example
 * <Skeleton lines={3} />
 */
export function Skeleton({ lines = 3, height }: { lines?: number; height?: number | string }) {
  if (height !== undefined) return <div className="skeleton" style={{ height }} aria-hidden="true" />
  return (
    <div aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <div key={i} className="skeleton-line" />)}
    </div>
  )
}

/**
 * Loading placeholder shaped like a list of rows with an avatar.
 * @example
 * <SkeletonList rows={4} />
 */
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

/**
 * Centered empty view: optional icon, a title, a short description and one action.
 * @example
 * <EmptyState title="No files yet" desc="Ask your Bot to create one." />
 */
export function EmptyState({ icon, title, desc, action }: {
  icon?: ReactNode
  title: string
  desc?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon" aria-hidden="true">{icon}</div>}
      <div className="empty-title">{title}</div>
      {desc && <div className="empty-desc">{desc}</div>}
      {action}
    </div>
  )
}

/**
 * On/off toggle for a boolean setting. Needs an accessible `label`.
 * @example
 * <Switch checked={on} onChange={setOn} label="Notifications" />
 */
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

/**
 * Keyboard key cap for shortcut hints.
 * @example
 * <Kbd>⌘K</Kbd>
 */
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>
/**
 * Indeterminate loading spinner with an accessible label.
 * @example
 * <Spinner />
 */
export const Spinner = ({ label = 'Loading' }: { label?: string }) => <span className="spinner" role="status" aria-label={label} />

/**
 * Pick-one control for 2 to 5 short options (radio group). Replaces ad-hoc `.seg`, `.stage-seg` and tab-bar CSS.
 * @example
 * <Segmented label="Theme" value={theme} options={['light', 'dark']} onChange={setTheme} />
 */
export function Segmented<T extends string>({ value, options, onChange, label, setting }: {
  /** Registry id of this row (see pages/settingRow.tsx). */
  setting?: string
  value: T
  options: { value: T; label: ReactNode }[] | readonly T[]
  onChange: (v: T) => void
  label: string
}) {
  const opts = (options as unknown[]).map((o) => (typeof o === 'string' ? { value: o as T, label: o } : (o as { value: T; label: ReactNode })))
  return (
    <div className="seg" role="radiogroup" aria-label={label} data-setting={setting}>
      {opts.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

/**
 * Label + control + error stack. `children` may be a function receiving the control id.
 * @example
 * <Field label="Name" error={err}>{(id) => <input id={id} value={v} onChange={onChange} />}</Field>
 */
export function Field({ label, error, setting, children }: {
  label: ReactNode
  /** Registry id of this row (see pages/settingRow.tsx). */
  setting?: string
  error?: ReactNode
  children: ReactNode | ((id: string) => ReactNode)
}) {
  const id = useId()
  return (
    <div className="field" data-setting={setting}>
      <label htmlFor={id}>{label}</label>
      {typeof children === 'function' ? children(id) : children}
      {error && <div className="error-text" role="alert">{error}</div>}
    </div>
  )
}

/**
 * Searchable pick-one from a fixed list; the value can only ever be one of `options` (never free text). A stored value outside the list shows as "Unknown (<value>)".
 * @example
 * <Combobox label="Model" value={model} options={models} onChange={setModel} />
 */
export function Combobox({ id, value, options, onChange, label }: {
  id?: string; value: string; options: string[]; onChange(v: string): void; label?: string
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [i, setI] = useState(0)
  const known = options.includes(value)
  // The list is fixed-positioned from the input's rect so no scrolling/overflow:hidden ancestor can clip it; it opens upward when there is more room above.
  const wrap = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<CSSProperties>()
  useLayoutEffect(() => {
    if (!open) return
    const calc = () => {
      const r = wrap.current!.getBoundingClientRect()
      const below = window.innerHeight - r.bottom - 12, above = r.top - 12
      const up = below < 200 && above > below
      setPlace({ position: 'fixed', left: r.left, width: r.width, right: 'auto', maxHeight: Math.max(96, Math.min(260, up ? above : below)), ...(up ? { top: 'auto', bottom: window.innerHeight - r.top + 4 } : { top: r.bottom + 4 }) })
    }
    calc()
    window.addEventListener('resize', calc)
    const onScroll = (e: Event) => { if (!(e.target as Element | null)?.classList?.contains?.('combo-list')) calc() }
    window.addEventListener('scroll', onScroll, true)
    return () => { window.removeEventListener('resize', calc); window.removeEventListener('scroll', onScroll, true) }
  }, [open])
  const shown = options.filter((o) => o.toLowerCase().includes(q.trim().toLowerCase()))
  useEffect(() => { if (open) document.getElementById(`${id}-opt-${i}`)?.scrollIntoView?.({ block: 'nearest' }) }, [open, i, id])
  const pick = (o: string) => { onChange(o); setOpen(false); setQ('') }
  return (
    <div className="combo" ref={wrap}>
      <input
        id={id} role="combobox" aria-label={label} aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" autoComplete="off" spellCheck={false}
        aria-invalid={!known && !!value}
        value={open ? q : known ? value : value ? `Unknown (${value})` : ''}
        placeholder={open ? (known ? value : 'Search…') : 'Pick one…'}
        onFocus={() => { setOpen(true); setQ(''); setI(0) }}
        onBlur={() => setOpen(false)}
        onChange={(e) => { setQ(e.target.value); setOpen(true); setI(0) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setI((n) => Math.max(0, Math.min(shown.length - 1, n + (e.key === 'ArrowDown' ? 1 : -1)))) }
          else if (e.key === 'Enter') { e.preventDefault(); if (open && shown[i]) pick(shown[i]!) }
          else if (e.key === 'Escape') { setOpen(false); setQ('') }
        }}
      />
      {open && (
        <ul id={`${id}-list`} className="combo-list" role="listbox" style={place}>
          {shown.length === 0 && <li className="hint">No match</li>}
          {shown.map((o, n) => (
            <li key={o} id={`${id}-opt-${n}`} role="option" aria-selected={o === value} className={n === i ? 'sel' : ''}
              onMouseDown={(e) => { e.preventDefault(); pick(o) }} onMouseMove={() => setI(n)}>{o}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])'

const modalStack: string[] = []
/**
 * True while any `Modal` is open (used to suppress global shortcuts).
 */
export const modalOpen = () => modalStack.length > 0

/**
 * Dialog shell: Esc closes, backdrop click closes, focus moves in, Tab is trapped, focus is restored on close.
 * @example
 * <Modal title="Rename" size="sm" onClose={close} footer={<button className="btn primary" onClick={save}>Save</button>}>
 *   <Field label="Name">{(id) => <input id={id} />}</Field>
 * </Modal>
 */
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
    modalStack.push(titleId)
    const first = el?.querySelector<HTMLElement>('[data-autofocus],[autofocus],input,textarea,select') ?? el?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? el)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== titleId) return
      if (e.key === 'Escape' && dismissable) { e.stopPropagation(); closeRef.current(); return }
      if (e.key !== 'Tab' || !el) return
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE))
      if (!items.length) { e.preventDefault(); return }
      const a = items[0]
      const z = items[items.length - 1]
      if (e.shiftKey && (document.activeElement === a || document.activeElement === el)) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => { document.removeEventListener('keydown', onKey, true); modalStack.splice(modalStack.indexOf(titleId), 1); prev?.focus?.() }
  }, [dismissable, titleId])

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (dismissable && e.target === e.currentTarget) onClose() }}>
      <div
        ref={ref} className={cx('modal', size)} role="dialog" aria-modal="true" tabIndex={-1}
        aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : label}
      >
        {title && (
          <div className="modal-head">
            <h2 id={titleId}>{title}</h2>
            {dismissable && <button className="btn ghost icon sm" onClick={onClose} aria-label="Close"><Icon name="x" size={14} /></button>}
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

/** Fallback for lazy pages/panes. */
export const PageFallback = () => <div className="page-fallback"><Spinner /></div>

type ConfirmOpts = { title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean }
type ConfirmReq = ConfirmOpts & { done: (ok: boolean) => void }
let confirmQ: ConfirmReq[] = []
let confirmListener: (() => void) | null = null
/** Queue a request; pure so it's testable without a DOM. */
export function pushConfirm(opts: ConfirmOpts): Promise<boolean> {
  if (confirmQ.some((q) => q.title === opts.title && (typeof q.body === 'string' || q.body === undefined) && q.body === opts.body)) return Promise.resolve(false)
  return new Promise((done) => { confirmQ = [...confirmQ, { ...opts, done }]; confirmListener?.() })
}
/**
 * Resolve the front `askConfirm` request; called by `ConfirmHost` only.
 */
export function resolveConfirm(ok: boolean) {
  const [head, ...rest] = confirmQ
  if (!head) return
  confirmQ = rest; head.done(ok); confirmListener?.()
}
/**
 * Styled stand-in for window.confirm; resolves false on Esc/backdrop/Cancel. Needs <ConfirmHost /> mounted.
 * @example
 * if (await askConfirm({ title: 'Delete chat?', confirmLabel: 'Delete', danger: true })) remove()
 */
export const askConfirm = pushConfirm

/**
 * Renders the queue of `askConfirm` dialogs. Mounted once at the app root.
 */
export function ConfirmHost() {
  const [, bump] = useState(0)
  useEffect(() => { confirmListener = () => bump((n) => n + 1); return () => { confirmListener = null } }, [])
  const r = confirmQ[0]
  if (!r) return null
  return (
    <Modal
      key={confirmQ.length + r.title} size="sm" title={r.title} onClose={() => resolveConfirm(false)}
      footer={<>
        <button className="btn ghost" onClick={() => resolveConfirm(false)}>Cancel</button>
        <button className={cx('btn', r.danger ? 'danger' : 'primary')} autoFocus data-autofocus onClick={() => resolveConfirm(true)}>{r.confirmLabel ?? 'Confirm'}</button>
      </>}
    >{r.body}</Modal>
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
/**
 * Alias of `useNow`.
 */
export const useTimer = useNow

/**
 * Shared tooltip for icon-only controls: fixed-position + portaled (never clipped), shows on hover and keyboard focus. Keep aria-label on the child.
 * @example
 * <Tip label="Close"><button className="btn sm ghost icon" aria-label="Close"><Icon name="x" size={14} /></button></Tip>
 */
export function Tip({ label, side = 'bottom', children }: { label: ReactNode; side?: 'right' | 'bottom' | 'top'; children: ReactElement }) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const ref = useRef<HTMLElement>(null)
  const p = children.props as Record<string, ((e: never) => void) | undefined>
  const show = () => {
    const r = ref.current?.getBoundingClientRect() // null when the child dropped the ref or already unmounted
    if (!r) return
    const cx = Math.min(Math.max(r.left + r.width / 2, 140), window.innerWidth - 140)
    setPos(side === 'right' ? { x: r.right + 10, y: r.top + r.height / 2 } : { x: cx, y: side === 'top' ? r.top - 8 : r.bottom + 8 })
  }
  const hide = () => setPos(null)
  // A shown tip never outlives its trigger's hover or focus: a menu opening under it, a key, a scroll, the window losing focus, or the pointer
  // being somewhere else all close it (a missed mouseleave used to leave tips stuck, two at once).
  useEffect(() => {
    if (!pos) return
    const away = (e: Event) => { if (e.type !== 'pointermove' || !ref.current?.contains(e.target as Node)) setPos(null) }
    const evs = ['pointerdown', 'keydown', 'wheel', 'pointermove'] as const
    evs.forEach((n) => document.addEventListener(n, away, true))
    window.addEventListener('blur', hide)
    window.addEventListener('scroll', hide, true)
    return () => { evs.forEach((n) => document.removeEventListener(n, away, true)); window.removeEventListener('blur', hide); window.removeEventListener('scroll', hide, true) }
  }, [pos])
  return (
    <>
      {cloneElement(children as ReactElement<Record<string, unknown>>, {
        ref,
        onMouseEnter: (e: never) => { p.onMouseEnter?.(e); show() },
        onMouseLeave: (e: never) => { p.onMouseLeave?.(e); hide() },
        onFocus: (e: React.FocusEvent<HTMLElement>) => { p.onFocus?.(e as never); if (e.currentTarget.matches(':focus-visible')) show() },
        onBlur: (e: never) => { p.onBlur?.(e); hide() },
        onClick: (e: never) => { hide(); p.onClick?.(e) },
      })}
      {pos && createPortal(<div className={`tip ${side}`} role="presentation" style={{ left: pos.x, top: pos.y }}>{label}</div>, document.body)}
    </>
  )
}

/** One selectable menu row; `danger` renders it red, `checked` shows a check mark. */
export type MenuLeaf = { label: string; icon?: IconName; keepOpen?: boolean; danger?: boolean; checked?: boolean; onSelect(): void }
/** `sub` makes it a group that expands in place (Move to ▸, Color ▸). */
export type MenuItem = 'sep' | MenuLeaf | { label: string; icon?: IconName; sub: MenuLeaf[] }

/**
 * Right-click menu at (x,y): arrows/Enter/Esc, closes on outside click or focus loss. Reusable for any item list.
 * @example
 * <ContextMenu x={pt.x} y={pt.y} onClose={() => setPt(null)} items={[{ label: 'Rename', icon: 'edit', onSelect: rename }, 'sep', { label: 'Delete', danger: true, onSelect: del }]} />
 */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x, y })
  const [openSub, setOpenSub] = useState<string | null>(null)
  // Keep the whole menu on screen: re-clamp whenever it grows (a submenu opening) or the window resizes; CSS max-height + scroll covers taller-than-window menus.
  const [vw, setVw] = useState(0)
  useEffect(() => {
    const on = () => setVw((n) => n + 1)
    window.addEventListener('resize', on)
    return () => window.removeEventListener('resize', on)
  }, [])
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    setPos({ x: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) })
  }, [x, y, openSub, vw])
  useEffect(() => { const m = ref.current; if (m && !m.contains(document.activeElement)) (m.querySelector<HTMLElement>('button:not(:disabled)') ?? m).focus() }, [items]) // focus the first live item; again when async items replace the focused one (version history loads after it opens) or the first is disabled: without focus inside, Esc never reaches the menu
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) onClose() }
    window.addEventListener('mousedown', down)
    return () => window.removeEventListener('mousedown', down)
  }, [onClose])
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); return onClose() }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const b = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])
    if (!b.length) return
    const i = b.indexOf(document.activeElement as HTMLElement)
    b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length]?.focus()
  }
  return createPortal(
    <div ref={ref} className="ctx-menu" role="menu" tabIndex={-1} style={{ left: pos.x, top: pos.y }} onKeyDown={key}
      onBlur={(e) => { if (!ref.current?.contains(e.relatedTarget as Node)) onClose() }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => it === 'sep' ? <div key={i} className="ctx-sep" role="separator" /> : 'sub' in it ? (
        <div key={it.label}>
          <button role="menuitem" className="ctx-item" aria-haspopup="menu" aria-expanded={openSub === it.label} onClick={() => setOpenSub(openSub === it.label ? null : it.label)}>
            {it.icon && <Icon name={it.icon} size={16} />}{it.label}<span className="spacer" /><span className={`ctx-chev${openSub === it.label ? ' open' : ''}`}><Icon name="chevron" size={12} /></span>
          </button>
          {openSub === it.label && (
            <div className="ctx-sub" role="menu" aria-label={it.label}>
              {it.sub.map((c) => (
                <button key={c.label} role="menuitemcheckbox" aria-checked={!!c.checked} className="ctx-item" onClick={() => { c.onSelect(); if (!c.keepOpen) onClose() }}>
                  <span className="ctx-check">{c.checked && <Icon name="check" size={13} />}</span>{c.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <button key={it.label} role="menuitem" className={`ctx-item${it.danger ? ' danger' : ''}`} onClick={() => { it.onSelect(); if (!it.keepOpen) onClose() }}>
          {it.icon && <Icon name={it.icon} size={16} />}{it.label}{it.checked && <><span className="spacer" /><Icon name="check" size={13} /></>}
        </button>
      ))}
    </div>, document.body)
}

// The shared primitives (ui/, ported from Astryx: see THIRD_PARTY_NOTICES.md). Legacy names above (Switch, Combobox, Modal, ContextMenu, Tip, Segmented) keep their own implementations until
// PR B migrates callers; the new equivalents are `Dialog`, `Tooltip`, `SegmentedControl` here and `Switch`, `Combobox`, `ContextMenu` from './ui/index'.
export { Button, Tooltip, Popover, Menu, MenuTrigger, Dialog, SegmentedControl, Checkbox, RadioGroup, Select, ToastHost, toast, dismissToast } from './ui/index'
export type { ButtonProps, TooltipProps, PopoverProps, MenuProps, MenuEntry, MenuGroup, DialogProps, SegmentOption, SelectOption, ToastItem, ToastOptions, ToastKind } from './ui/index'
