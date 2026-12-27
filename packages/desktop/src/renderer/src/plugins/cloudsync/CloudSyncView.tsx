import type { AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText } from '../../api'
import { NeedGoogle } from '../../components/apps/NeedGoogle'
import { useViewActive } from '../../components/KeepAlive'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { showToast } from '../../lib/toast'
import { Sec } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { askConfirm, Banner, Button, Field, Select, Spinner, Switch, useNow } from '../../ui'
import { t, tn } from '../../../../shared/i18n'
import { cloudApi, sizeText, type CloudBackup, type CloudState } from './api'
import './cloudsync.css'

type Act = (fn: () => Promise<CloudState>) => Promise<void>

export function Setup({ st, onState, onLeave }: { st: CloudState; onState(s: CloudState): void; onLeave?(): void }) {
  const [url, setUrl] = useState('')
  const [picked, setPicked] = useState('')
  const [pass, setPass] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const usable = st.accounts.filter((a) => !a.invalid)
  const account = usable.some((a) => a.id === picked) ? picked : usable.length === 1 ? usable[0]!.id : ''
  const ready = !!url.trim() && !!account && pass.length >= 8 && pass === again
  const copy = () => void navigator.clipboard.writeText(st.setupCommand).then(() => showToast(t('Copied'), { ms: 2000 }), () => showToast(t('Could not copy. Select the text and copy it.')))
  const connect = async () => {
    setBusy(true); setErr(null)
    try { onState(await cloudApi.connect({ url: url.trim(), accountId: account, passphrase: pass })) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const intro = <p className="hint">{t('Sync coding sessions and backups through your own free Cloudflare account.')}</p>
  if (!usable.length) return <>{intro}<NeedGoogle onLeave={onLeave} /></>
  return (
    <>
      {intro}
      <div className="tc-step" data-testid="tc-step-1">
        <span className="tc-num" aria-hidden="true">1</span>
        <div className="stack gap">
          <span>{t('Make a free Cloudflare account, then run this in a terminal.')}</span>
          <div className="cmd-box" role="group" aria-label={t('Setup command')}>
            <code className="cmd-text">{st.setupCommand}</code>
            <Button size="sm" icon="copy" onClick={copy}>{t('Copy')}</Button>
          </div>
        </div>
      </div>
      <div className="tc-step" data-testid="tc-step-2">
        <span className="tc-num" aria-hidden="true">2</span>
        <Field label={t('Paste the address it prints')}>{(id) => <input id={id} className="input mono" type="url" value={url} placeholder="https://" /* i18n-ignore */ spellCheck={false} autoComplete="off" onChange={(e) => setUrl(e.target.value)} />}</Field>
      </div>
      <div className="tc-step" data-testid="tc-step-3">
        <span className="tc-num" aria-hidden="true">3</span>
        <div className="stack gap-3">
          <Field label={t('Google account')}>{(id) => <Select id={id} label={t('Google account')} value={account} placeholder={t('Choose an account')} options={st.accounts.map((a) => ({ value: a.id, label: a.email, disabled: a.invalid }))} onChange={setPicked} />}</Field>
          <Field label={t('Passphrase (8+ characters)')}>{(id) => <input id={id} type="password" className="input" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />}</Field>
          <Field label={t('Passphrase again')} error={again && pass !== again ? t('Does not match') : undefined}>{(id) => <input id={id} type="password" className="input" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}</Field>
          <span className="hint">{t('Use the same passphrase on every computer. If you lose it, it cannot be recovered.')}</span>
          <span className="hint">{t('Cloudflare can see sizes, times and computer names, but not what is inside.')}</span>
        </div>
      </div>
      <div className="stack gap">
        {err && <Banner kind="error">{err}</Banner>}
        <span className="row gap"><Button variant="primary" disabled={!ready} loading={busy} onClick={() => void connect()}>{t('Connect')}</Button></span>
      </div>
    </>
  )
}

function OtherBackups() {
  const { navigate } = useApp()
  const [rows, setRows] = useState<CloudBackup[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [done, setDone] = useState<ReadonlySet<string>>(new Set())
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void cloudApi.backups().then((b) => setRows(b.filter((x) => !x.mine))).catch((e) => setErr(errText(e))) }, [])
  if (!rows.length && !err) return null
  const download = async (repo: string) => {
    setBusy(repo); setErr(null)
    try { await cloudApi.download(repo); setDone((d) => new Set(d).add(repo)) } catch (e) { setErr(errText(e)) } finally { setBusy(null) }
  }
  return (
    <Sec title={t('Backups from other computers')}>
      {rows.map((b) => {
        const last = Math.max(0, ...b.snapshots.map((s) => s.at))
        const when = last ? formatRelative(last, Date.now()) : t('Never')
        return (
          <SettingRow key={b.repo} label={t('Backup')} desc={`${when} · ${tn(b.snapshots.length, '{n} snapshot', '{n} snapshots')} · ${sizeText(b.bytes)}`}>
            {done.has(b.repo)
              ? <Button size="sm" variant="ghost" onClick={() => navigate('settings:data#apps.view.backup')}>{t('Open Backups')}</Button>
              : <Button size="sm" disabled={!!busy} loading={busy === b.repo} onClick={() => void download(b.repo)}>{t('Download')}</Button>}
          </SettingRow>
        )
      })}
      {done.size > 0 && <p className="hint" role="status">{t('Downloaded. You can now restore it from the Backups page.')}</p>}
      {err && <Banner kind="error">{err}</Banner>}
    </Sec>
  )
}

function Connected({ st, setting, act, busy, err }: { st: CloudState; setting?: string; act: Act; busy: string | null; err: string | null }) {
  const { navigate } = useApp()
  const now = useNow(30_000)
  const [doing, setDoing] = useState<'sync' | 'erase' | null>(null)
  const run = async (what: 'sync' | 'erase', fn: () => Promise<CloudState>) => { setDoing(what); try { await act(fn) } finally { setDoing(null) } }
  const status = (p: { on: boolean; lastAt?: number; error?: string }) => p.error ?? (!p.on ? t('Off') : p.lastAt ? t('Last synced {when}', { when: formatRelative(p.lastAt, now) }) : t('Not synced yet'))
  const erase = async () => {
    const ok = await askConfirm({ title: t('Delete everything in the cloud?'), body: t('Every synced session and backup copy in your cloud is deleted, and all computers are signed out. What is on your computers stays. This cannot be undone.'), confirmLabel: t('Delete everything'), danger: true })
    if (ok) await run('erase', cloudApi.erase)
  }
  const remove = async (d: { id: string; name: string }) => {
    if (await askConfirm({ title: t('Remove {name}?', { name: d.name }), body: t('It is signed out and stops syncing. What is on it stays.'), confirmLabel: t('Remove'), danger: true })) await act(() => cloudApi.removeDevice(d.id))
  }
  const disconnect = async () => {
    if (await askConfirm({ title: t('Disconnect this computer?'), body: t('It stops syncing. The copy in your cloud stays.'), confirmLabel: t('Disconnect') })) await act(cloudApi.disconnect)
  }
  return (
    <>
      <Sec title={t('Tabs Cloud')} setting={setting}>
        <SettingRow label={t('Connected')} desc={[st.email, st.url?.replace(/^https?:\/\//, '')].filter(Boolean).join(' · ')}>
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => void disconnect()}>{t('Disconnect')}</Button>
        </SettingRow>
        <SettingRow label={t('Sync coding sessions')} desc={status(st.sessions)}>
          <Button size="sm" disabled={st.running || !!busy} loading={doing === 'sync' || st.running} onClick={() => void run('sync', cloudApi.sync)}>{t('Sync now')}</Button>
          <Switch label={t('Sync coding sessions')} checked={st.sessions.on} onChange={(v) => void act(() => cloudApi.save({ sessions: v }))} />
        </SettingRow>
        <SettingRow label={t('Copy backups')} desc={st.backup.ready ? status(st.backup) : t('Backups must be on, with a passphrase.')}>
          {!st.backup.ready && <Button size="sm" variant="ghost" onClick={() => navigate('settings:data#apps.view.backup')}>{t('Open Backups')}</Button>}
          <Switch label={t('Copy backups')} checked={st.backup.on} disabled={!st.backup.ready && !st.backup.on} onChange={(v) => void act(() => cloudApi.save({ backup: v }))} />
        </SettingRow>
        <SettingRow label={t('Space used')}>
          <span className="set-value">{st.usage ? t('{used} of {max}', { used: sizeText(st.usage.bytes), max: sizeText(st.usage.max) }) : t('Not known yet')}</span>
        </SettingRow>
        {err && <Banner kind="error">{err}</Banner>}
      </Sec>
      {!!st.devices?.length && (
        <Sec title={t('Computers')}>
          {st.devices.map((d) => (
            <div key={d.id} data-testid="tc-device">
              <SettingRow label={d.name} desc={d.current ? t('This computer') : t('Last seen {when}', { when: formatRelative(d.seen, now) })}>
                {!d.current && <Button size="sm" variant="ghost" aria-label={t('Remove {name}', { name: d.name })} disabled={!!busy} onClick={() => void remove(d)}>{t('Remove')}</Button>}
              </SettingRow>
            </div>
          ))}
        </Sec>
      )}
      <OtherBackups />
      <Sec title={t('Start over')}>
        <SettingRow label={t('Delete everything in the cloud')} desc={t('Your computers keep their own files.')}>
          <Button size="sm" variant="danger" disabled={!!busy} loading={doing === 'erase'} onClick={() => void erase()}>{t('Delete')}</Button>
        </SettingRow>
      </Sec>
    </>
  )
}

/** Settings > Connections > Tabs Cloud (also the plugin's app page in Dev mode): three steps to connect, then what syncs, the computers and the way out. */
export function CloudSyncView({ setting }: { plugin?: AppRow; onChanged?(): void; setting?: string }) {
  const [st, setSt] = useState<CloudState | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const viewActive = useViewActive()
  const seq = useRef(0) // a poll that started before a change must not undo it on screen
  const load = useCallback(() => {
    const at = seq.current
    return cloudApi.get().then((s) => { if (at === seq.current) { setSt(s); setLoadErr(null) } }).catch((e) => setLoadErr(errText(e)))
  }, [])
  const running = !!st?.running
  useEffect(() => {
    if (!viewActive) return
    void load()
    const h = setInterval(() => void load(), running ? 3000 : 15_000)
    return () => clearInterval(h)
  }, [load, viewActive, running])
  const onState = (s: CloudState) => { seq.current++; setSt(s); setErr(null) }
  const act: Act = async (fn) => {
    seq.current++; setBusy('act'); setErr(null)
    try { onState(await fn()) } catch (e) { setErr(errText(e)); void load() } finally { setBusy(null) }
  }
  if (!st) return <Sec title={t('Tabs Cloud')} setting={setting}>{loadErr ? <Banner kind="error" onRetry={() => void load()}>{loadErr}</Banner> : <Spinner label={t('Loading…')} />}</Sec>
  if (!st.connected) return <Sec title={t('Tabs Cloud')} setting={setting}><Setup st={st} onState={onState} /></Sec>
  return <Connected st={st} setting={setting} act={act} busy={busy} err={err} />
}
