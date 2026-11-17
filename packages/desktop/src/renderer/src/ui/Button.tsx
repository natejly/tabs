/*
 * Ported from Astryx (MIT, Copyright (c) 2026 Meta Platforms, Inc.), commit 484f7afb:
 *   packages/core/src/Button/Button.tsx   loading = aria-busy + click ignored + stays focusable, disabled swallows Enter/Space, icon-only needs an accessible name
 * Changes: React 18 (`forwardRef`, no `use()` contexts or `startTransition` click actions), no link/`as` rendering, no group or touch hit-area contexts
 * (the 28 px compact size already clears the 24 px target), `tip` wraps the button in Tooltip, skin is ui/primitives.css. See THIRD_PARTY_NOTICES.md.
 */
import { forwardRef, type ButtonHTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Icon, type IconName } from '../components/icons'
import { Tooltip } from './Tooltip'
import { cx } from './util'

type Common = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  /** `primary` near-white fill, `secondary` raised with border, `ghost` flat, `danger` filled red. Default secondary. */
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  /** `md` 32px, `sm` 28px. Default md. */
  size?: 'md' | 'sm'
  /** Leading icon (16px, 14px in sm). */
  icon?: IconName
  /** Shows a spinner in place of the icon, keeps the label, sets `aria-busy`, ignores clicks, stays focusable. */
  loading?: boolean
  /** Tooltip label (with `shortcut`); wraps the button in a Tooltip. Icon-only buttons should set it. */
  tip?: ReactNode
  shortcut?: string
}
/** Visible label, or no children and an `aria-label` for an icon-only square button. */
export type ButtonProps = Common & ({ children: ReactNode } | { children?: undefined; 'aria-label': string })

/**
 * The one button: four variants, two sizes, icon, loading and disabled states, one 2px focus ring. Icon-only buttons (no children) require `aria-label`.
 * @example
 * <Button variant="primary" icon="check" onClick={approve}>Approve</Button>
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', size = 'md', icon, loading, tip, shortcut, className, children, onClick, onKeyDown, type = 'button', disabled, ...rest }, ref) {
  const iconOnly = children === undefined || children === null || children === false
  const dead = !!disabled || !!loading
  const btn = (
    <button
      {...rest} ref={ref} type={type} disabled={disabled}
      className={cx('ui-btn', variant, size === 'sm' && 'sm', iconOnly && 'icon', className)}
      aria-busy={loading || undefined} aria-disabled={loading || undefined}
      onClick={(e: MouseEvent<HTMLButtonElement>) => { if (dead) { e.preventDefault(); e.stopPropagation(); return } onClick?.(e) }}
      onKeyDown={(e: KeyboardEvent<HTMLButtonElement>) => { if (loading && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); onKeyDown?.(e) }}
    >
      {loading ? <span className="ui-spin" aria-hidden="true" /> : icon && <Icon name={icon} size={size === 'sm' ? 14 : 16} />}
      {!iconOnly && <span className="ui-btn-label">{children}</span>}
    </button>
  )
  return tip ? <Tooltip label={tip} shortcut={shortcut}>{btn}</Tooltip> : btn
})
