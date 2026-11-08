import { ApiError, errText } from '../api'
import type { Settings } from '@boathouse/protocol'
import type { ReactNode } from 'react'
import { useDevMode } from '../lib/devMode'
import { shownError } from '../lib/visibility'
import { Banner } from '../ui'

export type Save = (patch: Partial<Settings>) => Promise<void>

export function Sec({ title, children, actions, setting }: { title: string; children: ReactNode; actions?: ReactNode; /** Registry id of the whole section (the marker sits on the element the page CSS styles, never on a wrapper). */ setting?: string }) {
  return (
    <section className="sec" aria-label={title} data-setting={setting}>
      {actions
        ? <div className="sec-head row" style={{ justifyContent: 'space-between' }}><h2 className="sec-title">{title}</h2><div className="row">{actions}</div></div>
        : <h2 className="sec-title">{title}</h2>}
      {children}
    </section>
  )
}

/** Inline error: short info banner for old servers, otherwise an error banner with Retry. */
export function ErrorBanner({ error, onRetry, onDismiss }: { error: unknown; onRetry?: () => void; onDismiss?: () => void }) {
  const dev = useDevMode()
  if (error === null || error === undefined || error === '') return null
  if (error instanceof ApiError && error.notImplemented) {
    return <Banner kind="info" onDismiss={onDismiss}>Not available yet</Banner>
  }
  return <Banner kind="error" onRetry={onRetry} onDismiss={onDismiss}>{shownError(errText(error), dev)}</Banner>
}

export const isUnavailable = (e: unknown) => e instanceof ApiError && e.notImplemented
