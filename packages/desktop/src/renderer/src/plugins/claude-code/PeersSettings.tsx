import type { CodePeer } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { errText } from '../../api'
import { formatRelative } from '../../lib/format'
import { askConfirm, Banner, Button, Field } from '../../ui'
import { startMachines } from '../../lib/startCoding'
import { peersApi } from './api'
import { rich } from '../../lib/i18nRich'
import { t } from '../../../../shared/i18n'

/** Settings > Models > Coding agents: Tabs servers on other computers. A session started on one is owned by it and keeps running when this computer is closed; this app lists and drives it through this computer's server. */
export function PeersSettings() {
  const [peers, setPeers] = useState<CodePeer[] | null>(null)
  const [url, setUrl] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [trying, setTrying] = useState<string | null>(null)
  const load = useCallback(() => peersApi.list().then(setPeers).catch((e) => { setPeers([]); setErr(errText(e)) }), [])
  useEffect(() => { void load(); const t = setInterval(() => void load(), 6000); return () => clearInterval(t) }, [load])
  const link = async () => {
    setBusy(true); setErr(null)
    try { await peersApi.link({ url: url.trim(), code: code.trim() }); setUrl(''); setCode(''); await load(); void startMachines.revalidate() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const retry = async (p: CodePeer) => {
    setTrying(p.id); setErr(null)
    try { await peersApi.retry(p.id); await load(); void startMachines.revalidate() } catch (e) { setErr(errText(e)) } finally { setTrying(null) }
  }
  const unlink = async (p: CodePeer) => {
    if (!(await askConfirm({ title: `Unlink ${p.name}?`, body: 'Its sessions keep running there. This computer stops listing and driving them, and its access to that server is revoked.', confirmLabel: t('Unlink') }))) return
    try { await peersApi.unlink(p.id); await load(); void startMachines.revalidate() } catch (e) { setErr(errText(e)) }
  }
  return (
    <div className="card" role="group" aria-label={t('Linked servers')} data-testid="peers-settings">
      <h3>{t('Linked servers')}</h3>
      <p className="hint">{rich('A computer that runs its own Tabs server owns the sessions started on it, so they keep going while this computer is closed. On that computer run <c>pnpm pair --owner --code-only</c>, then enter its address and the code here. The link reaches coding sessions only, and you can revoke it in that server\'s Settings > Devices.', { c: (x) => <code className="mono">{x}</code> })}</p>
      {peers?.map((p) => (
        <div key={p.id} className="row gap" data-testid="peer-row">
          <span className="grow"><b>{p.name}</b> <span className="hint">{p.online ? t('online') : p.error ?? t('offline')}{!p.online && p.lastOkAt ? ` · ${t('last seen {v0}', { v0: formatRelative(p.lastOkAt, Date.now()) })}` : ''}{p.sessions !== undefined ? ` · ${p.sessions} sessions` : ''}{p.online && p.route ? ` · ${t('now at {v0}', { v0: new URL(p.route).host })}` : ''}</span></span>
          {!p.online && <Button variant="ghost" size="sm" loading={trying === p.id} data-testid="peer-retry" onClick={() => void retry(p)}>{t('Try again')}</Button>}
          <Button variant="ghost" size="sm" onClick={() => void unlink(p)}>{t('Unlink')}</Button>
        </div>
      ))}
      <Field label={t('Its address')}>{(id) => <input id={id} value={url} placeholder={t('http://100.x.y.z:4000 or https://…')} onChange={(e) => setUrl(e.target.value)} />}</Field>
      <Field label={t('Pairing code')}>{(id) => <input id={id} className="mono" inputMode="numeric" value={code} maxLength={8} onChange={(e) => setCode(e.target.value)} />}</Field>
      <div><Button disabled={busy || !url.trim() || code.trim().length < 6} loading={busy} onClick={() => void link()}>{t('Link server')}</Button></div>
      {err && <Banner kind="error">{err}</Banner>}
    </div>
  )
}
