import { SECRET_PROVIDER_MODES, type SecretProviderMode, type SecretProviderView } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { notifyError } from '../../context'
import { ErrorBanner, Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Button, Field, Modal, Select, askConfirm } from '../../ui'
import { reloadProviders } from './SecretSourceInput'
import { t } from '../../../../shared/i18n'

function AddDialog({ onSaved, onClose }: { onSaved(l: SecretProviderView[]): void; onClose(): void }) {
  const [mode, setMode] = useState<SecretProviderMode>('desktop')
  const [name, setName] = useState('')
  const [account, setAccount] = useState('')
  const [host, setHost] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const ready = /^[a-z0-9_-]{1,40}$/.test(name) && (mode === 'desktop' || token.trim() !== '') && (mode !== 'connect' || /^https?:\/\//i.test(host.trim()))
  const save = async () => {
    setBusy(true)
    try {
      const r = await api.secretProviderAdd({ name, mode, ...(mode === 'desktop' && account.trim() ? { account: account.trim() } : {}), ...(mode === 'connect' ? { host: host.trim() } : {}), ...(mode !== 'desktop' ? { token: token.trim() } : {}) })
      onSaved(r.providers); onClose()
    } catch (e) { notifyError(e) } finally { setBusy(false) }
  }
  return (
    <Modal title={t('Add a 1Password account')} onClose={onClose} footer={<><Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button type="button" variant="primary" disabled={!ready || busy} loading={busy} onClick={() => void save()}>{t('Add')}</Button></>}>
      <div className="stack gap">
        <Field label={t('Name')}>{(id) => <input id={id} value={name} maxLength={40} placeholder={t('work')} onChange={(e) => setName(e.target.value.toLowerCase())} />}</Field>
        <Field label={t('Sign in with')}>{(id) => <Select id={id} label={t('Sign in with')} value={mode} options={SECRET_PROVIDER_MODES as unknown as { value: string; label: string }[]} onChange={(v) => setMode(v as SecretProviderMode)} />}</Field>
        {mode === 'desktop' && <Field label={t('Account (optional)')}>{(id) => <input id={id} value={account} maxLength={200} placeholder={t('my.1password.com')} onChange={(e) => setAccount(e.target.value)} />}</Field>}
        {mode === 'connect' && <Field label={t('Connect server address')}>{(id) => <input id={id} type="url" value={host} placeholder={t('http://localhost:8080')} onChange={(e) => setHost(e.target.value)} />}</Field>}
        {mode !== 'desktop' && <Field label={mode === 'connect' ? t('Connect token') : t('Service account token')}>{(id) => <input id={id} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />}</Field>}
        <p className="hint">{t('{v0} Reads stop after 45 seconds. Built against a test op; not checked against a real 1Password account.', { v0: mode === 'desktop' ? 'Uses the op command signed in through the 1Password app on this Mac. An account shorthand, sign-in address or id picks one account.' : 'The token is stored sealed on this computer and handed to op only for each read.' })}</p>
      </div>
    </Modal>
  )
}

/** Settings > Safety > Secret providers: named 1Password accounts that credential fields can read from. Values are read when needed and never stored. */
export function SecretProviders() {
  const [list, setList] = useState<SecretProviderView[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { api.secretProviders().then((r) => { setList(r.providers); setErr(null) }).catch(setErr) }, [])
  useEffect(load, [load])
  const changed = (l: SecretProviderView[]) => { setList(l); reloadProviders() }
  const remove = async (p: SecretProviderView) => {
    if (await askConfirm({ title: `Remove ${p.name}?`, body: 'Every field that reads from it is cleared. 1Password itself is not touched.', confirmLabel: t('Remove'), danger: true })) void api.secretProviderRemove(p.id).then((r) => changed(r.providers), notifyError)
  }
  return (
    <Sec title={t('Secret providers')}>
      <SettingRow setting="safety.secret-providers" label={t('1Password accounts')} desc={t('Let credential fields read from 1Password instead of holding a key. Unverified: built against a test op.')}>
        <Button type="button" size="sm" onClick={() => setAdding(true)}>{t('Add account')}</Button>
      </SettingRow>
      <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
      {(list ?? []).map((p) => (
        <div key={p.id} className="row gap" data-testid={`secret-provider-${p.name}`}>
          <strong>{p.name}</strong><span className="badge">{SECRET_PROVIDER_MODES.find((m) => m.value === p.mode)?.label}</span>
          <span className="muted truncate grow" title={p.host ?? p.account}>{p.host ?? p.account ?? ''}</span>
          <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${p.name}`} onClick={() => void remove(p)}>{t('Remove')}</Button>
        </div>
      ))}
      {list?.length === 0 && <p className="hint">{t('No accounts yet. A field then offers Value or a 1Password reference such as op://vault/item/field, with a Check button.')}</p>}
      {adding && <AddDialog onSaved={changed} onClose={() => setAdding(false)} />}
    </Sec>
  )
}
