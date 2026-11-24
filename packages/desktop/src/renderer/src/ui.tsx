import type { AgentStatus, AvatarSpec } from '@boathouse/protocol'
import { BotCrewmate } from './components/crewmate/BotCrewmate'
import { type CSSProperties, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Icon } from './components/icons'
import { Button } from './ui/Button'
import { Dialog } from './ui/Dialog'
import { hasOpenLayer } from './ui/hooks'
import { Tooltip } from './ui/Tooltip'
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
export function ChatIdentity({ agent, status, label, onOpen, onShow, open }: { agent: Parameters<typeof Avatar>[0]['agent']; /** This thread's state; defaults to the Bot's. */ status?: AgentStatus; /** The chat's name; defaults to the Bot's. */ label?: string; /** Makes the pill a button that opens the chat's menu. */ onOpen?(rect: DOMRect): void; /** Click does this instead of opening the menu (the rail opens Details); the menu moves to a chevron beside the pill, right-click, the menu key and ArrowDown. */ onShow?(): void; open?: boolean }) {
  const s = status ?? agent.status ?? 'idle'
  const name = label || agent.name
  const body = (<><Avatar agent={{ ...agent, status: s }} size={24} /><span className="chat-id-name truncate">{name}</span></>)
  const title = name === agent.name ? name : `${agent.name}: ${name}`
  if (onOpen) {
    const menu = (e: { currentTarget: HTMLElement }) => onOpen(e.currentTarget.getBoundingClientRect())
    const pill = <button type="button" className="chat-id" data-testid="chat-identity" aria-label={onShow ? `${name} — details` : name} aria-haspopup="menu" aria-expanded={!!open} title={onShow ? `${title} · Details` : title}
      onClick={onShow ?? menu}
      {...(onShow ? { onContextMenu: (e: React.MouseEvent<HTMLElement>) => { e.preventDefault(); menu(e) }, onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => { if (e.key === 'ArrowDown') { e.preventDefault(); menu(e) } } } : {})}>{body}</button>
    return onShow ? <>{pill}<ChatMenuChevron open={!!open} onOpen={onOpen} /></> : pill
  }
  return <div className="chat-id" data-testid="chat-identity" role="group" aria-label={name} title={title}>{body}</div>
}

/** The small chevron beside a pill whose click does something else: it opens the pill's menu. */
export function ChatMenuChevron({ open, onOpen }: { open: boolean; onOpen(rect: DOMRect): void }) {
  return <Button variant="ghost" icon="chevronDown" className="chat-id-chev" data-testid="chat-menu-chevron" aria-label="Chat menu" aria-haspopup="menu" aria-expanded={open} onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())} />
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
          {onDismiss && <Tooltip label="Dismiss"><button className="btn sm ghost icon" onClick={onDismiss} aria-label="Dismiss"><Icon name="x" size={14} /></button></Tooltip>}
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
 * True while any dialog, menu or popover is open (used to suppress global shortcuts).
 */
export const modalOpen = hasOpenLayer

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
    <Dialog
      key={confirmQ.length + r.title} size="sm" title={r.title} role={r.danger ? 'alertdialog' : 'dialog'} onClose={() => resolveConfirm(false)}
      footer={<>
        <Button variant="ghost" data-autofocus={r.danger ? true : undefined} onClick={() => resolveConfirm(false)}>Cancel</Button>
        <Button variant={r.danger ? 'danger' : 'primary'} data-autofocus={r.danger ? undefined : true} onClick={() => resolveConfirm(true)}>{r.confirmLabel ?? 'Confirm'}</Button>
      </>}
    >{r.body}</Dialog>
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

// The shared primitives (ui/, ported from Astryx: see THIRD_PARTY_NOTICES.md). Switch, Combobox, Modal, ContextMenu, Tip and Segmented are the legacy APIs on top of them (ui/legacy.tsx).
export { Button, Tooltip, Popover, PopoverTrigger, Menu, MenuTrigger, Dialog, SegmentedControl, Tabs, Checkbox, RadioGroup, Select, Switch } from './ui/index'
export { ComboboxAdapter as Combobox, ContextMenuAdapter as ContextMenu, ModalAdapter as Modal, SegmentedAdapter as Segmented, TipAdapter as Tip, type MenuItem, type MenuLeaf } from './ui/legacy'
export type { ButtonProps, TooltipProps, PopoverProps, MenuProps, MenuEntry, MenuGroup, DialogProps, SegmentOption, SelectOption } from './ui/index'
