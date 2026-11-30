import { useEffect, useState } from 'react'
import { errText } from '../api'
import { emit } from '../lib/bus'
import { getWorkspace } from '../lib/workspace'
import { Banner } from '../ui'

/** Shown for the whole run in the local workspace that was chosen because home was unreachable. No home configured: nothing to say. */
export function WorkspaceBanner() {
  const w = getWorkspace() // fixed for the run
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  if (!w?.fallback) return null
  const tryHome = async () => {
    setBusy(true)
    setNote(null)
    try {
      const r = await window.desktop.tryHome?.()
      if (r && !r.ok) setNote(r.error ?? "Still can't reach your home server.")
    } catch (e) { setNote(errText(e)) } finally { setBusy(false) } // on success the app relaunches
  }
  return (
    <Banner kind="warn" className="workspace-banner" retryLabel="Try home again" busy={busy} onRetry={() => void tryHome()}>
      <>Local workspace: not saved to your home server{note && <span className="hint"> {note}</span>}</>
    </Banner>
  )
}

type Outage = { name: string; retryAt: number; sustained: boolean }

/** Non-blocking: the connected backend stopped answering mid-run. Main retries on a backoff ladder; nothing relaunches unless the owner picks an action. */
export function ReconnectBanner() {
  const [o, setO] = useState<Outage | null>(null)
  const [now, setNow] = useState(Date.now())
  useEffect(() => window.desktop.onReconnect?.(setO), [])
  useEffect(() => {
    if (!o) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [o])
  if (!o) return null
  const secs = Math.max(0, Math.ceil((o.retryAt - now) / 1000))
  return (
    <Banner kind="warn" className="workspace-banner" retryLabel="Retry now" onRetry={() => void window.desktop.retryHomeNow?.()}>
      <>
        Reconnecting to {o.name}… {secs > 0 ? `retrying in ${secs}s` : 'retrying now'}
        {o.sustained && (
          <span className="banner-extra">
            {' '}<button className="btn sm" onClick={() => emit('switch-backend')}>Switch backend…</button>
            {' '}<button className="btn sm" onClick={() => void window.desktop.workLocally?.()}>Work locally</button>
          </span>
        )}
      </>
    </Banner>
  )
}
