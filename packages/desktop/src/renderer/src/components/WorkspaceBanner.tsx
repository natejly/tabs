import { useState } from 'react'
import { errText } from '../api'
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
