import { ApiError, errText } from '../api'
import { Banner } from '../ui'

/** Inline error: short info banner for old servers, otherwise an error banner with Retry. */
export function ErrorBanner({ error, onRetry, onDismiss }: { error: unknown; onRetry?: () => void; onDismiss?: () => void }) {
  if (error === null || error === undefined || error === '') return null
  if (error instanceof ApiError && error.notImplemented) {
    return <Banner kind="info" onDismiss={onDismiss}>Not available yet</Banner>
  }
  return <Banner kind="error" onRetry={onRetry} onDismiss={onDismiss}>{errText(error)}</Banner>
}

export const isUnavailable = (e: unknown) => e instanceof ApiError && e.notImplemented
