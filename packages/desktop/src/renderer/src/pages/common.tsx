import { ApiError, errText } from '../api'
import type { Settings } from '@boathouse/protocol'
import { useEffect, useState, type FC, type ReactNode } from 'react'
import type { SettingsPage } from '../lib/nav'
import { useDevMode } from '../lib/devMode'
import { shownError } from '../lib/visibility'
import { Icon } from '../components/icons'
import { Banner } from '../ui'
import { t } from '../../../shared/i18n'

export type Save = (patch: Partial<Settings>) => Promise<void>

/** What every Settings page and block gets. */
export type PageProps = { save: Save; devMode: boolean }

/** A plugin's contribution to a Settings page: plugins/<id>/settings.tsx exports `settingsPages` of these (pages/blocks.tsx places them). Without `group` it is one or more whole sections. */
export type SettingsBlock = {
  page: SettingsPage
  /** Bare rows for a section the page itself draws (`<GroupRows group>`), instead of a section of its own. */
  group?: string
  /** Folded under the page's "More". */
  more?: boolean
  /** Place on the page, in one line with the page's own sections (10, 20, 30…); within a group, among its rows. Default 100, after them; ties keep plugin order. */
  order?: number
  Page: FC<PageProps>
}

export function Sec({ title, children, actions, setting }: { title: string; children: ReactNode; actions?: ReactNode; /** Registry id of the whole section (the marker sits on the element the page CSS styles, never on a wrapper). */ setting?: string }) {
  return (
    <section className="sec" aria-label={title} data-setting={setting}>
      {actions
        ? <div className="sec-head row" style={{ justifyContent: 'space-between' }}><h2 className="sec-title">{title}</h2><div className="row gap">{actions}</div></div>
        : <h2 className="sec-title">{title}</h2>}
      {children}
    </section>
  )
}

/** Inline error: short info banner for old servers, otherwise an error banner with Retry. */
export function ErrorBanner({ error, title, onRetry, onDismiss }: { error: unknown; /** What failed, in plain words; the server's own line goes under it. */ title?: string; onRetry?: () => void; onDismiss?: () => void }) {
  const dev = useDevMode()
  if (error === null || error === undefined || error === '') return null
  if (error instanceof ApiError && error.notImplemented) {
    return <Banner kind="info" onDismiss={onDismiss}>{t('Not available yet')}</Banner>
  }
  // A refused request (4xx other than timeout and rate limit) fails the same way again: no Retry for it.
  const retry = error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429 ? undefined : onRetry
  const text = shownError(errText(error), dev)
  return <Banner kind="error" onRetry={retry} onDismiss={onDismiss}>{title ? <>{title}<div className="hint">{text}</div></> : text}</Banner>
}

export const isUnavailable = (e: unknown) => e instanceof ApiError && e.notImplemented

/** The words and arrow of a fold: the arrow turns when it is open. */
const MoreToggle = ({ open, onToggle, children }: { open: boolean; onToggle(): void; children: ReactNode }) => (
  <button type="button" className="more-toggle" aria-expanded={open} onClick={onToggle}>{children}<span className={open ? 'chev open' : 'chev'} aria-hidden="true"><Icon name="chevron" size={11} /></span></button>
)

/** The page's one collapsed "More" group: power settings that stay available without Dev mode. The toggle is the section title and the rows are its direct children, so the page card styles apply (no wrapper under .sec). */
// data-more also stops styles.css from hiding the section while collapsed (a title-only section is treated as empty)
export function MoreSec({ children, title, open: shown, onOpen }: { children: ReactNode; /** A named collapsed section (Models > Coding agents) instead of the page's one "More" group; it may be opened from outside. */ title?: string; open?: boolean; onOpen?(v: boolean): void }) {
  const [own, setOwn] = useState(false)
  const open = shown ?? own
  const setOpen = (v: boolean) => { setOwn(v); onOpen?.(v) }
  return (
    <section className="sec" aria-label={title ?? t('More')} data-more>
      <h2 className="sec-title"><MoreToggle open={open} onToggle={() => setOpen(!open)}>{title ?? t('More')}</MoreToggle></h2>
      {open && children}
    </section>
  )
}

/** The same fold inside a section that is not a page's own (a plugin's Voice section): a toggle row, then the rows as flat siblings. */
export function MoreRows({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className="set-row" data-more><MoreToggle open={open} onToggle={() => setOpen(!open)}>{t('More')}</MoreToggle></div>
      {open && children}
    </>
  )
}

/** The page's "More" fold when what it hides is whole sections: a heading toggle, then those sections as siblings. */
export function MoreBlocks({ children, defaultOpen = false }: { children: ReactNode; defaultOpen?: boolean }) {
  const [own, setOwn] = useState<boolean | null>(null)
  const open = own ?? defaultOpen
  return (
    <>
      <section className="sec" aria-label={t('More')} data-more><h2 className="sec-title"><MoreToggle open={open} onToggle={() => setOwn(!open)}>{t('More')}</MoreToggle></h2></section>
      {open && children}
    </>
  )
}

/** Number field that commits on blur / Enter and refuses out-of-range values. */
export function NumberInput({ id, value, min, max, int, unit, onCommit }: { id: string; value: number; min: number; max: number; int: boolean; unit: string; onCommit(n: number): void }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  const n = Number(draft)
  const bad = draft.trim() === '' || !Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))
  const commit = () => { if (bad) setDraft(String(value)); else if (n !== value) onCommit(n) }
  return (
    <div className="row gap">
      {unit && <span className="muted">{unit}</span>}
      <input id={id} type="number" inputMode="decimal" min={min} max={max} step={int ? 1 : 0.5} value={draft} aria-invalid={bad}
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
    </div>
  )
}
