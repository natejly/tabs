import { CODE_ENGINE_LABELS, type UsageSourceKind, type UsageSourceView } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { notifyError, useApp } from '../context'
import { profilesApi } from '../plugins/claude-code/api'
import { SecretSourceInput } from '../plugins/secrets/SecretSourceInput'
import { Button, Field, Modal, Select, Switch, askConfirm } from '../ui'
import { ErrorBanner, Sec } from './common'
import { SettingRow } from './settingRow'
import { t, tn } from '../../../shared/i18n'

const KINDS = [{ value: 'http', get label() { return t('HTTP source') } }, { value: 'cliproxy', get label() { return t('CLIProxyAPI hub') } }]
const NONE = ''

/** Engine accounts as `<engine>:<id>` options, for binding a source's windows to one. */
function useProfileOptions() {
  const [opts, setOpts] = useState([{ value: NONE, label: t('Not bound to an account') }])
  useEffect(() => {
    void profilesApi.list().then((all) => setOpts([{ value: NONE, label: t('Not bound to an account') }, ...Object.values(all).flat().map((p) => ({ value: `${p.engine}:${p.id}`, label: `${CODE_ENGINE_LABELS[p.engine] ?? p.engine}: ${p.name}` }))]), () => undefined)
  }, [])
  return opts
}

function AddDialog({ onSaved, onClose }: { onSaved(): void; onClose(): void }) {
  const [kind, setKind] = useState<UsageSourceKind>('http')
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [profile, setProfile] = useState(NONE)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const profiles = useProfileOptions()
  const ready = /^https?:\/\//i.test(url.trim()) && (kind === 'http' || key.trim() !== '')
  const body = () => ({ kind, url: url.trim(), ...(key.trim() ? { key: key.trim() } : {}) })
  const test = async () => { setMsg('Testing…'); try { const r = await api.usageSourceTest(body()); setMsg(r.ok ? `Reads ${r.accounts} account${r.accounts === 1 ? '' : 's'}${r.unreadProviders?.length ? `; cannot read ${r.unreadProviders.join(', ')}` : ''}.` : r.error ?? 'Could not read it.') } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not test') } }
  const save = async () => { setBusy(true); try { await api.usageSourceAdd({ ...body(), label: label.trim(), ...(profile ? { profile } : {}) }); onSaved(); onClose() } catch (e) { notifyError(e) } finally { setBusy(false) } }
  return (
    <Modal title={t('Add a quota source')} onClose={onClose} footer={<><Button type="button" variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button type="button" disabled={!ready} onClick={() => void test()}>{t('Test')}</Button><Button type="button" variant="primary" disabled={!ready || busy} loading={busy} onClick={() => void save()}>{t('Add')}</Button></>}>
      <div className="stack gap">
        <Field label={t('Kind')}>{(id) => <Select id={id} label={t('Kind')} value={kind} options={KINDS} onChange={(v) => setKind(v as UsageSourceKind)} />}</Field>
        <Field label={t('Name (optional)')}>{(id) => <input id={id} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />}</Field>
        <Field label={kind === 'http' ? t('Address of the GET endpoint') : t('Hub address')}>{(id) => <input id={id} type="url" value={url} placeholder={kind === 'http' ? 'https://example.test/quota' : 'http://localhost:8317'} onChange={(e) => setUrl(e.target.value)} />}</Field>
        <Field label={kind === 'http' ? t('Bearer token (optional)') : t('Management key')}>{(id) => <SecretSourceInput id={id} label={kind === 'http' ? t('Bearer token') : t('Management key')} value={key} onChange={setKey} input={(p) => <input id={id} type="password" autoComplete="off" value={p.value} onChange={(e) => p.onChange(e.target.value)} />} />}</Field>
        <Field label={t('Engine account')}>{(id) => <Select id={id} label={t('Engine account')} value={profile} options={profiles} onChange={setProfile} />}</Field>
        <p className="hint">{t('{v0} The token or key is stored sealed and never shown again.', { v0: kind === 'http' ? 'The endpoint answers { "version": 1, "accounts": [{ "id", "label", "windows": [{ "id", "kind", "label", "usedPercent", "resetsAt" }] }] }. Binding an account shows the windows on that account\'s coding sessions.' : 'Pools the Codex, Claude and Grok logins the hub holds under Limits.' })}</p>
        <p className="hint" role="status">{msg}</p>
      </div>
    </Modal>
  )
}

/** Usage > Limits, outside sources: an HTTP endpoint or a CLIProxyAPI-style hub that reports plan windows. Off until the switch is on; built against fake servers and not checked against a real one. */
export function UsageSources() {
  const { settings, patchSettings } = useApp()
  const cfg = settings.usageSources
  const [list, setList] = useState<UsageSourceView[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [err, setErr] = useState<unknown>(null)
  const load = useCallback(() => { api.usageSources().then((r) => { setList(r.sources); setErr(null) }).catch(setErr) }, [])
  useEffect(() => { if (cfg.enabled) load(); else setList(null) }, [cfg.enabled, load])
  const remove = async (s: UsageSourceView) => { if (await askConfirm({ title: `Remove ${s.label}?`, body: 'Its sealed key is deleted. The source itself is not touched.', confirmLabel: t('Remove'), danger: true })) void api.usageSourceRemove(s.id).then((r) => setList(r.sources), notifyError) }
  return (
    <Sec title={t('Outside quota sources')}>
      <SettingRow setting="usage.sources" label={t('Outside quota sources')} desc={t('Read plan limits from your own HTTP endpoint or a CLIProxyAPI hub. Unverified: built against test servers.')}>
        <Switch checked={cfg.enabled} label={t('Outside quota sources')} onChange={(v) => void patchSettings({ usageSources: { ...cfg, enabled: v } }).catch(notifyError)} />
      </SettingRow>
      <SettingRow setting="usage.reset-credits" label={t('Reset credits')} desc={t('Show banked Claude and Codex resets on Limits, with Use reset. Claude resets read the CLI\'s sign-in file. Unverified.')}>
        <Switch checked={cfg.resetCredits} label={t('Reset credits')} onChange={(v) => void patchSettings({ usageSources: { ...cfg, resetCredits: v } }).catch(notifyError)} />
      </SettingRow>
      {cfg.enabled && (
        <>
          <ErrorBanner error={err} onRetry={load} onDismiss={() => setErr(null)} />
          {(list ?? []).map((s) => (
            <div key={s.id} className="row gap" data-testid={`usage-source-${s.id}`}>
              <strong>{s.label}</strong><span className="badge">{s.kind === 'http' ? t('HTTP') : t('Hub')}</span>
              <span className="muted truncate grow" title={s.url}>{s.url}</span>
              {s.error ? <span className="badge warn" title={s.error}>{t('Failed')}</span> : s.accounts !== undefined ? <span className="muted">{tn(s.accounts, '{n} account', '{n} accounts')}</span> : null}
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${s.label}`} onClick={() => void remove(s)}>{t('Remove')}</Button>
            </div>
          ))}
          {list && list.some((s) => s.unreadProviders?.length) && <p className="hint">{t('The hub holds logins Tabs cannot read: {v0}.', { v0: [...new Set(list.flatMap((s) => s.unreadProviders ?? []))].join(', ') })}</p>}
          <div><Button type="button" size="sm" onClick={() => setAdding(true)}>{t('Add source')}</Button></div>
          {adding && <AddDialog onSaved={load} onClose={() => setAdding(false)} />}
        </>
      )}
    </Sec>
  )
}
