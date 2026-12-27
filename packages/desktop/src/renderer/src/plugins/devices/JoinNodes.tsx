import type { JoinBundle, JoinResult } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { api, errText } from '../../api'
import { Banner, Button, Dialog, Spinner, useNow } from '../../ui'
import { hostOf } from '../../lib/backends'
import { t } from '../../../../shared/i18n'
import { freshPhone } from './devices'
import { pairQr } from './qr'

/**
 * "Add a phone": one QR with a one-time code for every reachable node, then "<phone> is paired" once this server sees it. Codes are minted in main; the renderer only draws the link.
 * `children`: turning access on and the code to type; it calls `again` once a phone can reach this computer. A server keeps one live code, so making one to type ends the QR code's: only one of the two is ever shown (`typing`).
 */
export function AddPhoneDialog({ onClose, children }: { onClose(): void; children?(again: () => void, typing: boolean): ReactNode }) {
  const [bundle, setBundle] = useState<JoinBundle | null>(null)
  const [qr, setQr] = useState<{ src: string; size: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  const [paired, setPaired] = useState<string | null>(null)
  const before = useRef<Set<string> | null>(null) // devices already paired: anything else that turns up is the phone being added
  const mint = useCallback(() => {
    setBusy(true); setErr(null); setTyping(false); setPaired(null)
    const known = api.devices().then((l) => new Set(l.map((d) => d.id))).catch(() => null) // before the code exists, so a quick phone is not missed
    known.then((ids) => { before.current = ids; return window.desktop.mintJoinBundle!() }).then(setBundle).catch((e) => setErr(errText(e))).finally(() => setBusy(false))
  }, [])
  useEffect(mint, [mint])
  useEffect(() => {
    let live = true
    setQr(null)
    if (bundle?.link) pairQr(bundle.link, 'L').then((q) => { if (live) setQr(q) }).catch((e) => { if (live) setErr(errText(e)) })
    return () => { live = false }
  }, [bundle])
  useEffect(() => {
    if (paired || !bundle) return
    let live = true
    const timer = setInterval(() => void api.devices().then((l) => {
      const p = before.current && freshPhone(before.current, l)
      if (live && p) setPaired(p.label)
    }).catch(() => {}), 2000)
    return () => { live = false; clearInterval(timer) }
  }, [bundle, paired])
  const now = useNow(1000, !!bundle?.link)
  const left = bundle?.link ? Math.max(0, Math.ceil((bundle.expiresAt - now) / 1000)) : 0
  const instead = children && <div><Button size="sm" onClick={() => setTyping(true)}>{t('Enter a code instead')}</Button></div>
  const footer = paired
    ? <><Button disabled={busy} loading={busy} onClick={mint}>{t('Add another phone')}</Button><Button variant="primary" onClick={onClose}>{t('Done')}</Button></>
    : bundle?.link ? <><Button variant="ghost" onClick={onClose}>{t('Close')}</Button><Button variant={left > 0 || typing ? 'secondary' : 'primary'} disabled={busy} loading={busy} onClick={mint}>{typing ? t('Show the QR code') : t('New code')}</Button></>
    : <Button onClick={onClose}>{t('Close')}</Button>
  return (
    <Dialog title={t('Add a phone')} size="md" onClose={onClose} footer={footer}>
      <div className="stack gap">
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
        {!bundle && busy && <Spinner />}
        {paired ? <div className="pair-status" role="status"><span className="dot ok" aria-hidden /> <span>{t('{name} is paired. You can use Tabs on it now.', { name: paired })}</span></div> : <>
          {bundle?.link && !typing && (left > 0 ? (
            <>
              <p className="hint">{t('In the Tabs app on your phone, choose Scan the QR code. Tailscale has to be on there too.')}</p>
              <div className="row gap-4 wrap">
                {qr && <img src={qr.src} width={qr.size} height={qr.size} alt={t('Join QR code')} />}
                <div className="stack gap">
                  <div className="pair-status" role="status"><Spinner label={t('Waiting')} /> {t('Waiting for your phone…')}</div>
                  <span className="hint tnum">{t('Works once · expires in {v0}', { v0: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}</span>
                  {instead}
                </div>
              </div>
            </>
          ) : <><Banner kind="warn">{t('This code expired before a phone used it. Get a new code.')}</Banner>{instead}</>)}
          {bundle?.link && !typing && (
            <ul className="plain">
              {bundle.included.map((n) => <li key={n.url}><span className="badge ok">{t('Included')}</span> {n.name} <span className="hint mono">{hostOf(n.url)}</span></li>)}
              {bundle.skipped.map((n) => <li key={n.name}><span className="badge">{t('Skipped')}</span> {n.name} <span className="hint">{n.reason}</span></li>)}
            </ul>
          )}
          {children && (bundle?.link
            ? typing && children(mint, true)
            : (bundle || err) && children(mint, false))}
        </>}
      </div>
    </Dialog>
  )
}

/** What came of a join link, one row per server. Joining works one way, so each offers the other direction (`onBack`). */
export function JoinResults({ results, onBack }: { results: JoinResult[]; onBack?(backendId: string, name: string): Promise<{ kind: 'ok' | 'error'; text: string }> }) {
  const [busy, setBusy] = useState('')
  const [said, setSaid] = useState<Record<string, { kind: 'ok' | 'error'; text: string }>>({})
  const back = async (id: string, name: string) => {
    setBusy(id)
    const x = await onBack!(id, name)
    setBusy(''); setSaid((s) => ({ ...s, [id]: x }))
  }
  return (
    <ul className="stack gap-2 plain" role="status">
      {results.map((r) => {
        const id = r.backendId, answer = id ? said[id] : undefined
        return (
          <li key={r.url} className="stack gap-1">
            <div className="row gap-2 wrap">
              <span className={`badge ${r.ok ? 'ok' : 'bad'}`}>{r.ok ? t('Joined') : t('Failed')}</span> <span className="grow">{r.name}</span>
              {r.ok && id && onBack && answer?.kind !== 'ok' && (
                <Button size="sm" disabled={!!busy} loading={busy === id} aria-label={t('Pair both ways with {name}', { name: r.name })} onClick={() => void back(id, r.name)}>{t('Pair both ways')}</Button>
              )}
            </div>
            <span className="hint">{r.error ? errText(r.error) : answer?.text ?? t('You can use it from here: switch to it under Servers. To let it use this computer too, press Pair both ways.')}</span>
          </li>
        )
      })}
    </ul>
  )
}
