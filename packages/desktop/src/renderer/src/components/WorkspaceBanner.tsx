import { useEffect, useState } from 'react'
import { errText } from '../api'
import { useApp } from '../context'
import { getWorkspace } from '../lib/workspace'
import { Banner } from '../ui'
import type { ProbeReason } from '@boathouse/protocol'
import { outageDetail } from '../../../shared/outage'
import { t } from '../../../shared/i18n'

/** Shown for the whole run in the local workspace that was chosen because home was unreachable. No home configured: nothing to say. */
export function WorkspaceBanner() {
  const w = getWorkspace() // fixed for the run
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [name, setName] = useState('Your home server')
  useEffect(() => {
    void window.desktop.listBackends?.().then((l) => { const b = l.find((x) => x.url === w?.homeUrl); if (b) setName(b.name) }).catch(() => {})
  }, [w?.homeUrl])
  if (!w?.fallback) return null
  const tryHome = async () => {
    setBusy(true)
    setNote(null)
    try {
      const r = await window.desktop.tryHome?.()
      if (r && !r.ok) setNote(r.error ?? "Still can't reach it.")
    } catch (e) { setNote(errText(e)) } finally { setBusy(false) } // on success the app relaunches
  }
  return (
    <Banner kind="warn" className="workspace-banner" retryLabel={`Try ${name} again`} busy={busy} onRetry={() => void tryHome()}>
      <>{t('Using local. {name} is unreachable.', { name })}{note && <span className="hint"> {note}</span>}</>
    </Banner>
  )
}

type Outage = { name: string; retryAt: number; others: boolean; reason?: ProbeReason }

/** Non-blocking: the connected server stopped answering mid-run. Main retries on a backoff ladder; nothing relaunches unless the owner picks an action. */
export function ReconnectBanner() {
  const { navigate } = useApp()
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
        {o.reason === 'unauthorized' ? <span data-testid="outage-reason">{t('Sign-in expired, pair again. {name} no longer accepts this computer.', { name: o.name })}</span> : <>{t("Can't reach {name}.", { name: o.name })} <span data-testid="outage-reason">{outageDetail(o.reason)}.</span> {secs > 0 ? t('Retrying in {secs}s', { secs }) : t('Retrying now')}</>}
        <span className="banner-extra">
          {' '}<button className="btn sm" onClick={() => void window.desktop.workLocally?.()}>{t('Use local')}</button>
          {(o.reason === 'unauthorized' || o.reason === 'dns' || o.reason === 'tls') && <>{' '}<button className="btn sm" onClick={() => navigate('settings:backends')}>{o.reason === 'unauthorized' ? t('Pair again…') : t('Server settings…')}</button></>}
          {o.others && o.reason !== 'unauthorized' && o.reason !== 'dns' && o.reason !== 'tls' && <>{' '}<button className="btn sm" onClick={() => navigate('settings:backends')}>{t('Switch server…')}</button></>}
        </span>
      </>
    </Banner>
  )
}
