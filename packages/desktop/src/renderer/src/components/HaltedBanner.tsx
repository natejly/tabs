import { useState } from 'react'
import { errText } from '../api'
import { useApp } from '../context'

export function HaltedBanner() {
  const { halted, resume } = useApp()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (!halted) return null
  const go = async () => {
    setBusy(true)
    setErr(null)
    try { await resume() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  return (
    <div className="halted-banner" role="alert">
      <span className="dot bad" aria-hidden="true" />
      <span className="grow">
        Boathouse is stopped. Routines stay paused until you resume each one.
        {err && <span className="error-text"> {err}</span>}
      </span>
      <button className="btn sm" onClick={go} aria-busy={busy} disabled={busy}>Resume</button>
    </div>
  )
}
