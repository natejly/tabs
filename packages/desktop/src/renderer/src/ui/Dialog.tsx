/*
 * MIT-licensed parts (THIRD_PARTY_NOTICES.md); sources:
 *   packages/core/src/Dialog/Dialog.tsx, DialogHeader.tsx   modal semantics (role, aria-modal, labelledby), focus trap with initial focus and return, Escape, scrim press, scroll lock, inert background
 *   packages/core/src/hooks/useFocusTrap.ts, hooks/rootScrollStyles.ts   see hooks.ts
 * Changes: React 18, no native <dialog>/top-layer presentation (Electron's renderer has no need for it, and `inert` on <body> siblings gives the same isolation),
 * no touch sheet or imperative hook, widths are 400/520/720 (sm/md/lg) per the component sheet. See THIRD_PARTY_NOTICES.md.
 */
import { useId, useLayoutEffect, useRef, type KeyboardEventHandler, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Button } from './Button'
import { useDismiss, useFocusTrap, useInertOutside, useScrollLock } from './hooks'
import { cx } from './util'
import { fadeAway } from '../lib/motion'
import { t } from '../../../shared/i18n'

export type DialogProps = {
  /** Visible title (17/24 600); labels the dialog. Without it pass `label`. */
  title?: ReactNode
  /** Accessible name when there is no visible title. */
  label?: string
  /** `sm` 400, `md` 520, `lg` 720. Default md. */
  size?: 'sm' | 'md' | 'lg'
  onClose: () => void
  /** false: no Close button, no Escape, no scrim press (the caller must offer a way out). Default true. */
  dismissable?: boolean
  /** Controls in the title row, before Close. */
  actions?: ReactNode
  /** Button row, right aligned. */
  footer?: ReactNode
  /** `alertdialog` for a destructive confirm that needs an answer. */
  role?: 'dialog' | 'alertdialog'
  /** No header, body or footer wrappers and no surface: the caller's `className` draws the panel (a command palette). Focus, inert, scroll lock and Escape still apply. */
  bare?: boolean
  className?: string
  /** Extra class on the dim layer (a palette sits near the top). */
  scrimClassName?: string
  /** Escape typed in a field belongs to the field (Settings). */
  escapeKeepsFields?: boolean
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>
  children: ReactNode
}

/**
 * Modal dialog: three widths, focus moves in and is trapped, the page behind is inert and cannot scroll, Escape or a press on the dim area closes it, focus returns to what opened it.
 * Mount it to open it.
 * @example
 * {open && <Dialog title="Delete this chat?" size="sm" onClose={close} footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="danger" onClick={del}>Delete</Button></>}>This cannot be undone.</Dialog>}
 */
export function Dialog({ title, label, size = 'md', onClose, dismissable = true, actions, footer, role = 'dialog', bare, className, scrimClassName, escapeKeepsFields, onKeyDown, children }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null)
  const scrim = useRef<HTMLDivElement>(null)
  const titleId = useId()
  useDismiss({ active: true, onDismiss: onClose, inside: [panel], escape: dismissable && (escapeKeepsFields ? 'not-in-fields' : true), outside: false })
  useInertOutside(scrim, true) // declared before the trap: effect cleanups run in order, so on close the page is un-inerted before the trap returns focus to the opener
  useFocusTrap(panel, { active: true })
  useScrollLock(true)
  useLayoutEffect(() => { const s = scrim.current, p = panel.current; return () => { if (s && p) fadeAway(s, p) } }, [])
  return createPortal(
    <div ref={scrim} className={cx('ui-scrim', scrimClassName)} onPointerDown={(e) => { if (dismissable && e.target === e.currentTarget) onClose() }}>
      <div ref={panel} className={bare ? cx('ui-dialog-bare', className) : cx('ui-dialog', 'g-surface', 'xl', size !== 'md' && size, className)} role={role} aria-modal="true" tabIndex={-1} aria-labelledby={title ? titleId : undefined} aria-label={title ? undefined : label} onKeyDown={onKeyDown}>
        {bare ? children : <>
        {title && (
          <div className="ui-dialog-head">
            <h2 id={titleId}>{title}</h2>
            {actions}
            {dismissable && <Button variant="ghost" size="sm" icon="x" aria-label={t('Close')} data-skip-initial onClick={onClose} />}
          </div>
        )}
        <div className="ui-dialog-body">{children}</div>
        {footer && <div className="ui-dialog-foot">{footer}</div>}
        </>}
      </div>
    </div>, document.body)
}
