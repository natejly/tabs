import type { AppRow, IntegrationItem } from '@boathouse/protocol'
import { useState } from 'react'
import { api, errText } from '../../api'
import { actionOf, pillOf, reachWords, safeExternal, type CardAction, type CardState } from '../../lib/integrations'
import { Banner, Button, askConfirm } from '../../ui'
import { t } from '../../../../shared/i18n'
import { AppIcon } from './AppIcon'
import { AppDetail } from './AppDetail'

/**
 * The card opened in place: header, status, the one action, Disconnect and the docs link. INT-5b replaces this with the full detail (Access, Available to, grouped tools, scopes).
 * A card with changed tools opens the existing Apps detail instead, which holds the accept-changes flow.
 */
export function IntegrationStub({ item, row, state, busy, onBack, onAction, onChanged }: { item: IntegrationItem; row?: AppRow; state: CardState; busy: boolean; onBack(): void; onAction(a: CardAction): void; onChanged(): void }) {
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  if (state === 'review' && row) return <AppDetail row={row} onBack={onBack} onChanged={onChanged} />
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
  return (
    <div className="page">
      <div className="row gap"><Button type="button" size="sm" icon="chevron" onClick={onBack}>{t('Back')}</Button></div>
      <div className="row gap">
        <AppIcon icon={item.icon} name={item.name} homepage={item.homepage} />
        <div className="stack grow"><strong>{item.name}</strong><span className="hint">{item.description}</span></div>
        <span className={`badge ${pill.tone}`}>{pill.label}</span>{item.status === 'unverified' && <span className="badge">{t('Unverified')}</span>}
      </div>
      {row?.account?.label && connected && <p className="hint">{t('Signed in as {label}', { label: row.account.label })}</p>}
      {state === 'unreachable' && <p className="hint" role="status">{t('Last try: {why}.', { why: reachWords(row?.reachClass) })}</p>}
      {state === 'unavailable' && item.blocker && <p className="hint">{item.blocker}</p>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {note && <Banner kind="info" onDismiss={() => setNote(null)}>{note}</Banner>}
      <div className="row gap wrap">
        {act && <Button variant="primary" disabled={busy || working} loading={busy} onClick={() => onAction(act.action)}>{act.label}</Button>}
        {connected && <Button variant="danger" disabled={busy || working} loading={working} onClick={() => void disconnect()}>{t('Disconnect')}</Button>}
        {docs && <Button type="button" onClick={() => void window.desktop.openExternal(docs)}>{t('Open help')}</Button>}
      </div>
    </div>
  )
}
