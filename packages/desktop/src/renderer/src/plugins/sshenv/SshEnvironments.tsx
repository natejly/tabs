import { useCallback, useEffect, useState } from 'react'
import { errText, req } from '../../api'
import { useApp } from '../../context'
import { Sec } from '../../pages/common'
import { schemaPatch } from '../SchemaSettings'
import { useViewActive } from '../../components/KeepAlive'
import { askConfirm, Banner, Button, Dialog, Field, Switch, useNow } from '../../ui'
import { Combobox } from '../../ui/Select'
import { clock, hostLabel, outdated, secondsLeft, stageText, type DiscoveredHost, type SshEnvView } from './ssh'
import { t } from '../../../../shared/i18n'

interface Prompt { id: string; host: string; text: string; kind: 'password' | 'confirm'; expiresAt: number }
interface State { enabled: boolean; hosts: DiscoveredHost[]; envs: SshEnvView[]; prompts: Prompt[]; latest?: string }

/** What ssh asked (a password, or whether to trust a host key), with the time left. T3's SSH prompt dialog. */
function PromptDialog({ p, onDone }: { p: Prompt; onDone(): void }) {
  const [value, setValue] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const now = useNow(1000)
  const send = (v: string | null) => req('POST', `/api/ssh/prompts/${p.id}`, { value: v }).then(onDone).catch((e) => setErr(errText(e)))
  return (
    <Dialog title={p.kind === 'confirm' ? `Trust ${p.host}?` : `Password for ${p.host}`} size="sm" onClose={() => void send(null)} footer={p.kind === 'confirm'
      ? <><Button variant="ghost" onClick={() => void send(null)}>{t('Cancel')}</Button><Button onClick={() => void send('no')}>{t('No')}</Button><Button variant="primary" onClick={() => void send('yes')}>{t('Yes, continue')}</Button></>
      : <><Button variant="ghost" onClick={() => void send(null)}>{t('Cancel')}</Button><Button variant="primary" disabled={!value} onClick={() => void send(value)}>{t('Connect')}</Button></>}>
      <div className="stack gap">
        <p className="hint">{p.text}</p>
        {p.kind === 'password' && <Field label={t('Password')}>{(id) => <input id={id} type="password" autoFocus autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && value) void send(value) }} />}</Field>}
        <span className="hint">{t('Goes to ssh for this connection only; Tabs does not keep it. Asks again in {v0}.', { v0: clock(secondsLeft(p.expiresAt, now)) })}</span>
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      </div>
    </Dialog>
  )
}

function AddDialog({ hosts, onClose, onAdded }: { hosts: DiscoveredHost[]; onClose(): void; onAdded(): void }) {
  const [host, setHost] = useState(''), [user, setUser] = useState(''), [port, setPort] = useState(''), [label, setLabel] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pick = (alias: string) => { const h = hosts.find((x) => x.alias === alias); setHost(alias); setUser(h?.user ?? ''); setPort(h?.port ? String(h.port) : '') }
  const add = () => {
    setBusy(true); setErr(null)
    req('POST', '/api/ssh/envs', { host: host.trim(), ...(user.trim() ? { user: user.trim() } : {}), ...(port.trim() ? { port: Number(port) } : {}), ...(label.trim() ? { label: label.trim() } : {}) })
      .then(() => { onAdded(); onClose() }).catch((e) => setErr(errText(e))).finally(() => setBusy(false))
  }
  return (
    <Dialog title={t('Add a computer by SSH')} size="md" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" loading={busy} disabled={!host.trim() || (!!port && !(Number(port) > 0 && Number(port) < 65536))} onClick={add}>{t('Add')}</Button></>}>
      <div className="stack gap">
        <p className="hint">{t('Tabs copies its daemon to the host over ssh (the host needs Node 22 and tar), starts it, and connects it back to this server through a tunnel. You will be asked here if ssh needs a password.')}</p>
        {hosts.length > 0 && <Field label={t('From your SSH config')}>{(id) => <Combobox id={id} label={t('Known hosts')} value={hosts.some((h) => h.alias === host) ? host : ''} options={hosts.map((h) => ({ value: h.alias, label: hostLabel(h) }))} onChange={pick} placeholder={t('Search your SSH hosts…')} />}</Field>}
        <Field label={t('Host or alias')}>{(id) => <input id={id} value={host} placeholder={t('name, alias or address')} onChange={(e) => setHost(e.target.value)} />}</Field>
        <div className="row gap-3">
          <Field label={t('User')}>{(id) => <input id={id} value={user} placeholder={t('default')} onChange={(e) => setUser(e.target.value)} />}</Field>
          <Field label={t('Port')}>{(id) => <input id={id} value={port} inputMode="numeric" placeholder="22" onChange={(e) => setPort(e.target.value.replace(/\D/g, ''))} />}</Field>
        </div>
        <Field label={t('Name in Tabs')}>{(id) => <input id={id} value={label} maxLength={60} placeholder={host || t('Same as the host')} onChange={(e) => setLabel(e.target.value)} />}</Field>
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      </div>
    </Dialog>
  )
}

function ForwardDialog({ e, onClose, onDone }: { e: SshEnvView; onClose(): void; onDone(): void }) {
  const [port, setPort] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const go = () => req('POST', `/api/ssh/envs/${e.id}/forwards`, { remotePort: Number(port) }).then(() => { onDone(); onClose() }).catch((x) => setErr(errText(x)))
  return (
    <Dialog title={`Forward a port from ${e.label}`} size="sm" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>{t('Cancel')}</Button><Button variant="primary" disabled={!(Number(port) > 0 && Number(port) < 65536)} onClick={() => void go()}>{t('Forward')}</Button></>}>
      <div className="stack gap">
        <Field label={t('Port on the host')}>{(id) => <input id={id} autoFocus inputMode="numeric" value={port} placeholder="3000" onChange={(x) => setPort(x.target.value.replace(/\D/g, ''))} />}</Field>
        <span className="hint">{t('It opens on this computer at 127.0.0.1 on a free port, only while Tabs runs.')}</span>
        {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      </div>
    </Dialog>
  )
}

/** Settings > Connections: computers added by SSH. Off until switched on (it runs ssh and a daemon on other machines). */
export function SshEnvironments() {
  const { settings, patchSettings } = useApp()
  const on = settings.plugins?.sshenv?.enabled === true
  const [s, setS] = useState<State | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [fwd, setFwd] = useState<SshEnvView | null>(null)
  const active = useViewActive()
  const load = useCallback(() => { req<State>('GET', '/api/ssh/state').then((x) => { setS(x); setErr(null) }).catch((e) => setErr(errText(e))) }, [])
  const busy = !!s?.envs.some((e) => e.busy) || !!s?.prompts.length
  useEffect(() => { if (on) load() }, [on, load])
  useEffect(() => { if (!on || !active) return; const t = setInterval(load, busy ? 1000 : 8000); return () => clearInterval(t) }, [on, active, busy, load])
  const act = (fn: () => Promise<unknown>) => { setErr(null); fn().then(load).catch((e) => setErr(errText(e))) }
  return (
    <Sec title={t('SSH environments')} setting="devices.ssh" actions={on ? <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding(true)}>{t('Add a computer')}</Button> : undefined}>
      <Field label={t('Use SSH environments')}>{() => <Switch checked={on} label={t('Use SSH environments')} showLabel onChange={(v) => act(() => patchSettings(schemaPatch('sshenv', 'enabled', v)))} />}</Field>
      <span className="hint desc">{t('Add a computer by its SSH host. Tabs runs ssh on this Mac, puts its daemon in ~/.boathouse on that computer, and keeps a tunnel open so it can reach this server. Off: Tabs starts no ssh connection. Not yet tried against a real host.')}</span>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {on && s && !s.envs.length && <span className="hint">{t('No SSH computers yet.')}</span>}
      {on && !!s?.envs.length && <ul className="plain">
        {s.envs.map((e) => (
          <li key={e.id} className="row gap-3">
            <span className={`dot ${e.error ? 'bad' : e.busy ? 'idle' : e.tunnel === 'up' ? 'ok' : 'idle'}`} role="img" aria-label={stageText(e)} />
            <div className="grow stack">
              <span className="item-title">{e.label}</span>
              <span className="hint">{e.host ? `${e.user ? `${e.user}@` : ''}${e.host}${e.port ? `:${e.port}` : ''} · ` : ''}{stageText(e)}{e.runtimeVersion ? ` · runtime ${e.runtimeVersion}` : ''}</span>
              {e.error && <span className="hint error">{e.error}</span>}
              {e.forwards.map((f) => (
                <span key={f.id} className="row gap-2 hint">{t('Port {port} on {label} is at', { port: f.remotePort, label: e.label })} <span className="mono">127.0.0.1:{f.localPort}</span>
                  <Button size="sm" variant="ghost" onClick={() => act(() => req('DELETE', `/api/ssh/envs/${e.id}/forwards/${f.id}`))}>{t('Stop')}</Button></span>
              ))}
            </div>
            {outdated(e, s.latest) && <span className="badge" title={t('This host runs an older runtime than this Mac builds')}>{t('Update available')}</span>}
            {!e.busy && e.stage !== 'error' && <>
              <Button size="sm" variant="ghost" onClick={() => act(() => req('POST', `/api/ssh/envs/${e.id}/update`))}>{t('Update')}</Button>
              <Button size="sm" variant="ghost" onClick={() => setFwd(e)}>{t('Forward a port')}</Button>
            </>}
            <Button size="sm" variant="ghost" disabled={e.busy && e.stage !== 'error'} onClick={async () => { if (await askConfirm({ title: `Remove ${e.label}?`, body: 'Tabs closes the tunnel, stops the daemon there and forgets this computer. Its files stay on the host.', confirmLabel: t('Remove'), danger: true })) act(() => req('DELETE', `/api/ssh/envs/${e.id}`)) }}>{t('Remove')}</Button>
          </li>
        ))}
      </ul>}
      {adding && s && <AddDialog hosts={s.hosts} onClose={() => setAdding(false)} onAdded={load} />}
      {fwd && <ForwardDialog e={fwd} onClose={() => setFwd(null)} onDone={load} />}
      {s?.prompts[0] && <PromptDialog key={s.prompts[0].id} p={s.prompts[0]} onDone={load} />}
    </Sec>
  )
}
