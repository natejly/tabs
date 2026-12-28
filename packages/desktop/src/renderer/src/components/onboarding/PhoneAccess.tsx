import type { BindStatus } from '@tabs/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../../api'
import { TAILSCALE_DOWNLOAD } from './cards'
import { Button } from '../../ui'
import { pairsAlone } from '../../plugins/devices/devices'
import { t } from '../../../../shared/i18n'

const link = (
  <a href={TAILSCALE_DOWNLOAD} onClick={(e) => { e.preventDefault(); void window.desktop.openExternal(TAILSCALE_DOWNLOAD).catch(() => {}) }}>{TAILSCALE_DOWNLOAD}</a>
)

/** One line and one action. `step` and `card` can leave; `row` stays for Settings. */
export function PhoneAccess({ kind, onSkip, onNext, setting }: { kind: 'step' | 'row' | 'card'; onSkip?: () => void; onNext?: () => void; setting?: string }) {
  const [ready, setReady] = useState(false)
  const [installed, setInstalled] = useState(false)
  const [ip, setIp] = useState<string | undefined>()
  const [bind, setBind] = useState<BindStatus>({ hosts: [] })
  const [phoneDone, setPhoneDone] = useState(false)
  const [showResult, setShowResult] = useState(false)
  const [reachable, setReachable] = useState<boolean | null>(null)
  const [restart, setRestart] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const seen = useRef(false)

  useEffect(() => {
    let dead = false
    void (async () => {
      const [d, b, o] = await Promise.all([
        window.desktop.tailscaleIp?.().catch(() => ({ installed: false as boolean, ip: undefined as string | undefined })) ?? Promise.resolve({ installed: false, ip: undefined as string | undefined }),
        api.bind().catch((): BindStatus => ({ hosts: [] })),
        api.onboarding().catch(() => ({ phoneDone: false as boolean | undefined })),
      ])
      if (dead) return
      setInstalled(d.installed)
      setIp(d.ip)
      setBind(b)
      setPhoneDone(o.phoneDone === true)
      const live = !!(b.tailnetIp && b.hosts.includes(b.tailnetIp))
      if (kind === 'row' && live) {
        setShowResult(true)
        setReachable(await window.desktop.tailscaleReachable?.(d.ip ?? b.tailnetIp!) ?? false)
      } else if (kind === 'row' && b.restartRequired) {
        setShowResult(true)
        setRestart(true)
      }
      if (!dead) setReady(true)
    })()
    return () => { dead = true }
  }, [kind])

  const bound = !!(bind.tailnetIp && bind.hosts.includes(bind.tailnetIp))
  useEffect(() => {
    if (!ready || kind === 'row' || seen.current) return
    seen.current = true
    if (bound || phoneDone) onSkip?.()
  }, [ready, kind, bound, phoneDone, onSkip])

  const leave = async (go?: () => void) => {
    setBusy(true)
    try { await api.completePhone() } catch { /* the step still ends */ }
    setBusy(false)
    go?.()
  }
  const listen = async () => {
    if (!ip) return
    setBusy(true); setErr(null)
    try {
      const r = await api.setBind(ip, true) // the line at the button says it
      setBind(r)
      if (r.restartRequired || (r.tailnetIp && !r.hosts.includes(r.tailnetIp))) {
        setRestart(true); setReachable(null)
      } else {
        setRestart(false)
        setReachable(await window.desktop.tailscaleReachable?.(ip) ?? false)
      }
      setShowResult(true)
    } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }

  const addr = (showResult ? bind.tailnetIp ?? ip : ip) ?? ''
  const line = !ready ? 'Checking…'
    : !installed ? <>{t('Tailscale is not installed.')} {link}</>
    : !ip && !addr ? 'No tailnet address.'
    : showResult && restart ? `${addr} · ${t('Turned on, but not open yet. Tabs tries again every minute.')}`
    : showResult && reachable !== null ? `${addr} · reachable ${reachable ? 'yes' : 'no'}`
    : addr
  const canListen = ready && !!ip && (kind === 'row' || !showResult)
  const canLeave = kind !== 'row' && ready && showResult
  const canSkip = kind !== 'row' && ready && !showResult && (!installed || !ip)

  const button = canListen ? <Button disabled={busy} loading={busy} onClick={() => void listen()}>{t('Listen on {ip}', { ip })}</Button>
    : canSkip ? <Button disabled={busy} onClick={() => void leave(onSkip)}>{t('Skip')}</Button>
    : canLeave ? <Button disabled={busy} onClick={() => void leave(onNext ?? onSkip)}>{t('Next')}</Button>
    : null
  const pairs = canListen && bind.autoPair !== 'off' && <span className="hint">{pairsAlone()}</span>
  if (kind === 'row') {
    return (
      <div className="field" data-setting={setting}>
        <div className="row gap-3">
          <div className="grow stack">
            <span className="item-title">{t('Phone access (Tailscale)')}</span>
            <span className="hint">{line}</span>
            {pairs}
            {err && <div className="error-text" role="alert">{err}</div>}
          </div>
          {button}
        </div>
      </div>
    )
  }
  return (
    <div className="stack gap">
      <p className="hint">{line}</p>
      {pairs}
      {err && <div className="error-text" role="alert">{err}</div>}
      {button}
    </div>
  )
}
