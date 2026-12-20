import { useState } from 'react'
import { t } from '../../../shared/i18n'
import { errText } from '../api'
import { useApp } from '../context'
import { Banner } from '../ui'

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
    <Banner kind="error" className="halted-banner" retryLabel="Resume" busy={busy} onRetry={go}>
      <>{t('Stopped')}{err && <span className="error-text"> {err}</span>}</>
    </Banner>
  )
}
