import type { JoinBundle, JoinResult } from '@boathouse/protocol'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { errText } from '../../api'
import { Banner, Button, Dialog, Spinner, useNow } from '../../ui'
import { hostOf } from '../../lib/backends'
import { t } from '../../../../shared/i18n'
import { pairQr } from './qr'

const ask = (): Promise<string | null> => window.desktop.phonePaired?.().catch(() => null) ?? Promise.resolve(null)

/**
 * "Add a phone": one QR with a one-time code for every reachable node, then "<phone> is paired" once one of them sees it. Codes are minted in main, which also asks those servers for the phone; the renderer only draws the link.
 * `children`: turning access on and the code to type; it calls `again` once a phone can reach this computer. A server keeps one live code, so making one to type ends the QR code's: only one of the two is ever shown (`typing`).
 */
export function AddPhoneDialog({ onClose, children }: { onClose(): void; children?(again: () => void, typing: boolean): ReactNode }) {
  const [bundle, setBundle] = useState<JoinBundle | null>(null)
  const [qr, setQr] = useState<{ src: string; size: number } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  const [paired, setPaired] = useState<string | null>(null)
  const [opened, setOpened] = useState(false) // access was turned on in here: said by the dialog, as `children` is drawn afresh for the new code
  const mint = useCallback((first = false) => {
    setBusy(true); setErr(null); setTyping(false); setPaired(null); setOpened(false)
    setBundle(null) // the old code is used, ended or about to be: never back on screen while the new one is made
    const make = () => window.desktop.mintJoinBundle!(first).then(setBundle)
    ;(first ? make() : ask().then((p) => (p ? setPaired(p) : make()))).catch((e) => setErr(errText(e))).finally(() => setBusy(false)) // a phone that paired just before "New code" is told, not asked again
  }, [])
  useEffect(() => mint(true), [mint])
  useEffect(() => {
    let live = true
    setQr(null)
    if (bundle?.link) pairQr(bundle.link, 'L').then((q) => { if (live) setQr(q) }).catch((e) => { if (live) setErr(errText(e)) })
    return () => { live = false }
  }, [bundle])
  useEffect(() => {
    if (paired || !bundle) return
    let live = true
    const timer = setInterval(() => void ask().then((p) => { if (live && p) setPaired(p) }), 2000)
    return () => { live = false; clearInterval(timer) }
  }, [bundle, paired])
  const again = () => { mint(); setOpened(true) }
  const now = useNow(1000, !!bundle?.link)
  const left = bundle?.link ? Math.max(0, Math.ceil((bundle.expiresAt - now) / 1000)) : 0
  const instead = children && <div><Button size="sm" onClick={() => setTyping(true)}>{t('Enter a code instead')}</Button></div>
  const footer = paired
    ? <><Button disabled={busy} loading={busy} onClick={() => mint(true)}>{t('Add another phone')}</Button><Button variant="primary" onClick={onClose}>{t('Done')}</Button></>
    : bundle?.link ? <><Button variant="ghost" onClick={onClose}>{t('Close')}</Button><Button variant={left > 0 || typing ? 'secondary' : 'primary'} disabled={busy} loading={busy} onClick={() => mint()}>{typing ? t('Show the QR code') : t('New code')}</Button></>
    : <Button onClick={onClose}>{t('Close')}</Button>
  return (
    <Dialog title={t('Add a phone')} size="md" onClose={onClose} footer={footer}>
      <div className="stack gap">
        {err && <Banner kind="error" onRetry={() => mint()} busy={busy}>{err}</Banner>}
        {opened && !paired && <p className="hint" role="status">{t('Access is on.')}</p>}
        {!bundle && busy && <Spinner />}
        {paired ? <div className="pair-status" role="status"><span className="dot ok" aria-hidden /> <span>{t('{name} is paired. You can use Tabs on it now.', { name: paired })}</span></div> : <>
          {bundle?.link && !typing && (left > 0 ? (
            <>
              <p className="hint">{t('In the Tabs app on your phone, choose Scan the QR code. Tailscale has to be on there too.')}</p>
              <div className="row gap-4 wrap">
                {qr && <img src={qr.src} width={qr.size} height={qr.size} alt={t('Join QR code')} />}
                <div className="stack gap">
                  {bundle.watched !== false && <div className="pair-status" role="status"><Spinner label={t('Waiting')} /> {t('Waiting for your phone…')}</div>}
                  <span className="hint tnum">{t('Works once · expires in {v0}', { v0: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` })}</span>
                  {instead}
                </div>
              </div>
            </>
          ) : <><Banner kind="warn">{bundle.watched === false ? t('This code expired. Get a new code.') : t('This code expired before a phone used it. Get a new code.')}</Banner>{instead}</>)}
          {bundle?.link && !typing && (
            <ul className="plain">
              {bundle.included.map((n) => <li key={n.url}><span className="badge ok">{t('Included')}</span> {n.name} <span className="hint mono">{hostOf(n.url)}</span></li>)}
              {bundle.skipped.map((n) => <li key={n.name}><span className="badge">{t('Skipped')}</span> {n.name} <span className="hint">{n.reason}</span></li>)}
            </ul>
          )}
          {children && (bundle?.link
            ? typing && children(again, true)
            : (bundle || err) && children(again, false))}
        </>}
      </div>
    </Dialog>
  )
}

/** What came of a join link, one row per server: whether it may run things here (the box in the join question), and the other direction (`onBack`), which joining does not set up. */
export function JoinResults({ results, onBack }: { results: JoinResult[]; onBack?(backendId: string, name: string): Promise<{ kind: 'ok' | 'error'; text: string } | null> }) {
  const [busy, setBusy] = useState('')
  const [said, setSaid] = useState<Record<string, { kind: 'ok' | 'error'; text: string }>>({})
  const back = async (id: string, name: string) => {
    setBusy(id)
    const x = await onBack!(id, name)
    setBusy(''); if (x) setSaid((s) => ({ ...s, [id]: x }))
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
            <span className="hint">{r.error ? errText(r.error) : answer?.text ?? (r.serves ? t('You can switch to it under Servers. It can run commands and use files on this computer.') : t('You can switch to it under Servers. It cannot run commands or use files on this computer.'))}</span>
          </li>
        )
      })}
    </ul>
  )
}
