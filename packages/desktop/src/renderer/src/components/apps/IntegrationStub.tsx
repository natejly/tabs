import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { actionOf, pillOf, reachWords, safeExternal, type CardAction, type CardState } from '../../lib/integrations'
import { Banner, Button, askConfirm } from '../../ui'
import { t } from '../../../../shared/i18n'
import { AppDetail, Back, DetailHead } from './AppDetail'

/** A catalog service opened in place: status, the one action, Disconnect and the docs link; once connected, its app page with the same buttons. */
export function IntegrationStub({ item, row, state, busy, onBack, onAction, onChanged }: { item: IntegrationItem; row?: AppRow; state: CardState; busy: boolean; onBack(): void; onAction(a: CardAction): void; onChanged(): void }) {
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const pill = pillOf(state, item)
  const act = actionOf(state)
  const connected = item.state === 'connected'
  const docs = safeExternal(item.docs)
  const disconnect = async () => {
    const ok = await askConfirm({ title: t('Disconnect {name}?', { name: item.name }), body: t('Tabs asks {name} to end the sign-in and deletes its copy. Bots lose the tools until you connect again.', { name: item.name }), confirmLabel: t('Disconnect'), danger: true })
    if (!ok) return
    setWorking(true); setErr(null)
    try {
      const r = await api.integrationDisconnect(item.id)
      setNote(r.wording === 'revoked' ? t('Revoked at {name}.', { name: item.name }) : t('Removed from Tabs. To finish, remove Tabs in {name}\'s own settings.', { name: item.name }))
      onChanged()
    } catch (e) { setErr(errText(e)) } finally { setWorking(false) }
  }
  const actions = (
    <>
      {act && state !== 'review' && <Button variant={state === 'unreachable' ? 'secondary' : 'primary'} disabled={busy || working} loading={busy} onClick={() => onAction(act.action)}>{act.label}</Button>}
      {connected && <Button disabled={busy || working} loading={working} onClick={() => void disconnect()}>{t('Disconnect')}</Button>}
      {docs && <Button type="button" variant="ghost" onClick={() => void window.desktop.openExternal(docs)}>{t('Open help')}</Button>}
    </>
  )
  const notes = (
    <>
      {state === 'unreachable' && <p className="hint" role="status">{t('Last try: {why}.', { why: reachWords(row?.reachClass) })}</p>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {note && <Banner kind="info" onDismiss={() => setNote(null)}>{note}</Banner>}
    </>
  )
  // A connected service is an app: its page holds the tool permissions and the accept-changes step, with this service's own Disconnect.
  if (connected && row) return <AppDetail row={row} onBack={onBack} onChanged={onChanged} catalog={actions} pill={pill} extra={notes} />
  return (
    <div className="page app-detail">
      <Back onBack={onBack} />
      <DetailHead icon={item.icon} name={item.name} homepage={item.homepage} desc={<p className="hint desc">{item.description}</p>} actions={actions}>
        {(pill.label || item.status === 'unverified') && <div className="row gap wrap">{pill.label && <span className={`badge ${pill.tone}`}>{pill.label}</span>}{item.status === 'unverified' && <span className="badge">{t('Unverified')}</span>}</div>}
      </DetailHead>
      {state === 'unavailable' && item.blocker && <p className="hint">{item.blocker}</p>}
      {notes}
    </div>
  )
}
