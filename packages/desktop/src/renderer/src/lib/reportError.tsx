import { Component, type ReactNode } from 'react'
import { redact } from '@boathouse/protocol/redact'
import { api } from '../api'
import { devModeOn } from './devMode'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

const seen = new Map<string, number>()

/** Fire-and-forget. Identical messages within 10 s are dropped; a failed report is swallowed (never reported again). */
export function reportError(err: unknown): void {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : JSON.stringify(err))
    const now = Date.now()
    if (now - (seen.get(e.message) ?? 0) < 10_000) return
    seen.set(e.message, now)
    void api.reportError({ source: 'renderer', msg: redact(e.message), stack: e.stack && redact(e.stack) }).catch(() => {})
  } catch { /* never throw from a handler */ }
}

export function installErrorReporting(): void {
  window.addEventListener('error', (ev) => reportError(ev.error ?? ev.message))
  window.addEventListener('unhandledrejection', (ev) => reportError(ev.reason))
}

export class ErrorBoundary extends Component<{ children: ReactNode; /** Quiet replacement for a local boundary; the root keeps the full-page Reload card. */ fallback?: (error: Error) => ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  componentDidCatch(error: Error) { reportError(error) }
  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (this.props.fallback) return this.props.fallback(error)
    return (
      <div className="empty-state" role="alert">
        <div className="empty-title">{t('Something went wrong')}</div>
        {devModeOn() && <div className="empty-desc">{redact(error.message)}</div>}
        <Button onClick={() => location.reload()} variant="primary">{t('Reload')}</Button>
      </div>
    )
  }
}
