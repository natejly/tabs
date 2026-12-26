import { useCallback, useEffect, useState } from 'react'
import { forPlatform } from '../../../../shared/platformWords'
import { errText, req } from '../../api'
import { useApp } from '../../context'
import { Sec } from '../../pages/common'
import { schemaPatch } from '../SchemaSettings'
import { askConfirm, Banner, Button, Checkbox, Dialog, Field, Select, Switch, type SelectOption } from '../../ui'
import { t } from '../../../../shared/i18n'

export interface SourceView { id: string; kind: 'local' | 'ssh' | 'cloud' | 'pool'; name: string; host?: string; user?: string; port?: number; apiUrl?: string; hasToken?: boolean; sessionMinutes?: number; idleMinutes?: number; maxSessions?: number }
interface State { remote: boolean; pools: boolean; defaults: { sessionMinutes: number; idleMinutes: number; maxSessions: number }; sources: SourceView[] }
interface Check { name: string; ok: boolean; detail: string }
const KIND_LABEL: Record<string, string> = { local: 'This Mac', ssh: 'Mac over SSH', cloud: 'Cloud simulators', pool: 'Device pool' }
const num = (s: string) => Number(s.replace(/\D/g, ''))

/** The device sources the panel can pick from, for the Simulator panel's source select. */
export function useSources() {
  const [s, setS] = useState<SourceView[]>([])
  useEffect(() => { req<State>('GET', '/api/devicepanel/sources').then((r) => setS(r.sources)).catch(() => undefined) }, [])
  return s
}

function AddDialog({ st, onClose, onAdded }: { st: State; onClose(): void; onAdded(): void }) {
  const [kind, setKind] = useState<'ssh' | 'cloud' | 'pool'>('ssh')
  const [name, setName] = useState(''), [host, setHost] = useState(''), [user, setUser] = useState(''), [port, setPort] = useState('')
  const [url, setUrl] = useState(''), [token, setToken] = useState(''), [helpers, setHelpers] = useState(true)
  const [sess, setSess] = useState(String(st.defaults.sessionMinutes)), [idle, setIdle] = useState(String(st.defaults.idleMinutes)), [max, setMax] = useState(String(st.defaults.maxSessions))
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false)
  const kinds: SelectOption[] = [{ value: 'ssh', label: KIND_LABEL.ssh! }, { value: 'cloud', label: KIND_LABEL.cloud! }, ...(st.pools ? [{ value: 'pool', label: `${KIND_LABEL.pool} (Labs)` }] : [])]
  const caps = kind !== 'ssh'
  const bad = !name.trim() || (kind === 'ssh' ? !host.trim() : !url.trim()) || (caps && !(num(sess) >= 1 && num(sess) <= 115 && num(idle) >= 1 && num(idle) <= 115 && num(max) >= 1 && num(max) <= 10))
  const add = () => {
    setBusy(true); setErr(null)
    const body = kind === 'ssh'
      ? { kind, name: name.trim(), host: host.trim(), ...(user.trim() ? { user: user.trim() } : {}), ...(port ? { port: num(port) } : {}), installHelpers: helpers }
      : { kind, name: name.trim(), apiUrl: url.trim(), ...(token ? { token } : {}), sessionMinutes: num(sess), idleMinutes: num(idle), maxSessions: num(max) }
    req('POST', '/api/devicepanel/sources', body).then(() => { onAdded(); onClose() }).catch((e) => setErr(errText(e))).finally(() => setBusy(false))
  }
  return (
    <Dialog title={t('Add a device source')} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={bad} onClick={add}>{t('Add')}</Button></>}>
      <div className="stack gap">
        <Field label={t('Kind')}>{() => <Select value={kind} onChange={(v) => setKind(v as typeof kind)} options={kinds} label={t('Source kind')} />}</Field>
        <Field label={t('Name')}>{(id) => <input id={id} value={name} maxLength={60} placeholder={kind === 'ssh' ? t('Mac mini') : t('Cloud simulators')} onChange={(e) => setName(e.target.value)} />}</Field>
        {kind === 'ssh' ? <>
          <p className="hint">{t('A Mac you can reach with an SSH key (no password prompts here). Needs Node 22.12 or newer, npm and Xcode there. The first listing installs idb for taps and typing.')}</p>
          <Field label={t('Host or alias')}>{(id) => <input id={id} value={host} placeholder={t('mini.local')} onChange={(e) => setHost(e.target.value)} />}</Field>
          <div className="row gap-3">
            <Field label={t('User')}>{(id) => <input id={id} value={user} placeholder={t('default')} onChange={(e) => setUser(e.target.value)} />}</Field>
            <Field label={t('Port')}>{(id) => <input id={id} value={port} inputMode="numeric" placeholder="22" onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} />}</Field>
          </div>
          <Checkbox checked={helpers} onChange={setHelpers} label={t('Install helpers on first listing (idb, through Homebrew)')} />
        </> : <>
          <p className="hint">{t('{v0} Not tried against a real account yet.', { v0: kind === 'cloud' ? 'A cloud simulator service. Sessions end at the caps below.' : 'A pool of devices, including enrolled phones. Devices are leased until the caps below.' })}</p>
          <Field label={t('Service address')}>{(id) => <input id={id} value={url} placeholder={t('https://')} onChange={(e) => setUrl(e.target.value)} />}</Field>
          <Field label={t('Access token')}>{(id) => <input id={id} type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />}</Field>
          <div className="row gap-3">
            <Field label={t('Session cap (minutes, 1-115)')}>{(id) => <input id={id} inputMode="numeric" value={sess} onChange={(e) => setSess(e.target.value.replace(/\D/g, ''))} />}</Field>
            <Field label={t('Idle cap (minutes)')}>{(id) => <input id={id} inputMode="numeric" value={idle} onChange={(e) => setIdle(e.target.value.replace(/\D/g, ''))} />}</Field>
            <Field label={t('Open at once (1-10)')}>{(id) => <input id={id} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))} />}</Field>
          </div>
        </>}
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      </div>
    </Dialog>
  )
}

/** Settings > Connections: where devices run. Off until Remote device sources is switched on. */
export function DeviceSources() {
  const { settings, patchSettings } = useApp()
  const use = settings.plugins?.devicepanel?.useDevices === true
  const [st, setSt] = useState<State | null>(null)
  const [err, setErr] = useState<string | null>(null), [adding, setAdding] = useState(false)
  const [info, setInfo] = useState<Record<string, { checks?: Check[]; versions?: Record<string, string>; busy?: boolean }>>({})
  const load = useCallback(() => { req<State>('GET', '/api/devicepanel/sources').then((x) => { setSt(x); setErr(null) }).catch((e) => setErr(errText(e))) }, [])
  useEffect(() => { if (use) load() }, [use, load, settings.plugins?.devicepanel?.remoteSources, settings.plugins?.devicepanel?.poolsLabs])
  const set = (id: string, v: (typeof info)[string]) => setInfo((m) => ({ ...m, [id]: v }))
  const test = (id: string) => { set(id, { busy: true }); req<{ checks: Check[] }>('POST', `/api/devicepanel/sources/${id}/test`).then((r) => set(id, { checks: r.checks })).catch((e) => { set(id, {}); setErr(errText(e)) }) }
  const versions = (id: string) => { set(id, { busy: true }); req<{ versions: Record<string, string> }>('GET', `/api/devicepanel/sources/${id}/versions`).then((r) => set(id, { versions: r.versions })).catch((e) => { set(id, {}); setErr(errText(e)) }) }
  const remote = settings.plugins?.devicepanel?.remoteSources === true
  return (
    <Sec title={t('Device sources')} setting="devices.sources" actions={use && remote ? <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding(true)}>{t('Add source')}</Button> : undefined}>
      <Field label={t('Remote device sources')}>{() => <Switch checked={remote} label={t('Remote device sources')} showLabel onChange={(v) => void patchSettings(schemaPatch('devicepanel', 'remoteSources', v))} />}</Field>
      <Field label={t('Device pools (Labs)')}>{() => <Switch checked={settings.plugins?.devicepanel?.poolsLabs === true} label={t('Device pools (Labs)')} showLabel onChange={(v) => void patchSettings(schemaPatch('devicepanel', 'poolsLabs', v))} />}</Field>
      <span className="hint desc">{t('Choose where the Simulator panel and a Bot\'s device tools run devices: another Mac over SSH, a cloud simulator service, or a device pool. Needs Use devices. Off: only simulators on this Mac. Not yet tried against a real host or account.')}</span>
      {!use && <span className="hint">{t('Turn on Use devices in the Simulator plugin settings first.')}</span>}
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {use && st && <ul className="plain">
        {st.sources.map((s) => {
          const i = info[s.id]
          return (
            <li key={s.id} className="row gap-3">
              <div className="grow stack">
                <span className="item-title">{s.name}</span>
                <span className="hint">{forPlatform(KIND_LABEL[s.kind] ?? '')}{s.host ? ` · ${s.user ? `${s.user}@` : ''}${s.host}${s.port ? `:${s.port}` : ''}` : ''}{s.apiUrl ? ` · ${s.apiUrl}` : ''}{s.kind === 'cloud' || s.kind === 'pool' ? ` · ${s.sessionMinutes} min session, ${s.idleMinutes} min idle, ${s.maxSessions} at once` : ''}</span>
                {i?.checks?.map((c) => <span key={c.name} className={`hint${c.ok ? '' : ' error'}`}>{c.ok ? t('OK') : t('Problem')}: {c.name} ({c.detail})</span>)}
                {i?.versions && <span className="hint">{Object.keys(i.versions).length ? Object.entries(i.versions).map(([k, v]) => `${k} ${v}`).join(' · ') : t('No device tools reported a version')}</span>}
              </div>
              {s.kind !== 'local' && <Button size="sm" variant="ghost" disabled={i?.busy} onClick={() => test(s.id)}>{t('Test connection')}</Button>}
              <Button size="sm" variant="ghost" disabled={i?.busy} onClick={() => versions(s.id)}>{t('Check versions')}</Button>
              {s.kind !== 'local' && <Button size="sm" variant="ghost" onClick={async () => { if (await askConfirm({ title: `Remove ${s.name}?`, body: 'Tabs forgets this source. Nothing is changed on the host or the service.', confirmLabel: t('Remove'), danger: true })) req('DELETE', `/api/devicepanel/sources/${s.id}`).then(load).catch((e) => setErr(errText(e))) }}>{t('Remove')}</Button>}
            </li>
          )
        })}
      </ul>}
      {adding && st && <AddDialog st={st} onClose={() => setAdding(false)} onAdded={load} />}
    </Sec>
  )
}
