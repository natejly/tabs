import type { AppRow } from '@boathouse/protocol'
import { SettingRow } from '../../pages/settingRow'
import { useCallback, useEffect, useState } from 'react'
import { errText, req } from '../../api'
import { useApp } from '../../context'
import { formatRelative } from '../../lib/format'
import { Banner, Field, Switch, Button } from '../../ui'
import { Sec } from '../../pages/common'
import { t, tn, localeTag, t as tl } from '../../../../shared/i18n'
import { DataFolders, FolderNotice, type DataFolderState } from './DataFolder'

// Client types for /api/apps/backup. Kept in one place so they are easy to align with the server plugin.
export type BackupTarget = 'local' | 'external' | 'cloud'
export type BackupConfig = {
  enabled: boolean
  mode: 'keychain' | 'passphrase'
  intervalHours: number
  keep: number
  targets: { local: { path: string }; external?: { volume: string }; cloud?: { path: string } }
}
export type BackupPlace = { name: string; path: string }
export type BackupRun = { at: number; status: 'ok' | 'skipped' | 'error'; message?: string; /** How many files were left out. */ skipped?: number; /** The first of them by name; an older server sends only the count, which also holds files deleted meanwhile, so it is not shown. */ left?: { path: string; why: 'large' | 'read' }[] }
export type BackupState = { /** False when the server has no keychain (not a Mac); unset on an older server. */ keychain?: boolean; config: BackupConfig; volumes: BackupPlace[]; cloudFolders: BackupPlace[]; lastRuns: Partial<Record<BackupTarget, BackupRun>>; running: boolean; folder?: DataFolderState }
export type BackupSnapshot = { id: string; at: number; repo: string; current: boolean }
/** PUT body: the config plus a passphrase only when mode is 'passphrase'. The server never echoes it. */
export type BackupSave = BackupConfig & { passphrase?: string }

const base = '/api/apps/backup'
const backupApi = {
  get: () => req<BackupState>('GET', base),
  save: (b: BackupSave) => req<BackupState>('PUT', base, b),
  run: () => req<{ ok: boolean; lastRuns: BackupState['lastRuns'] }>('POST', `${base}/run`, {}),
  verify: () => req<{ ok: boolean; checked: number; errors: { path: string; error: string }[]; snapshot: string; target: BackupTarget; message: string }>('POST', `${base}/verify`, {}),
  snapshots: (target: BackupTarget) => req<BackupSnapshot[]>('GET', `${base}/snapshots?target=${target}`),
  restore: (b: { target: BackupTarget; snapshot: string; repo: string; dest: string; passphrase?: string }) => req<{ dest: string; files: number; /** What will not open in the restored folder; unset on an older server. */ warnings?: string[] }>('POST', `${base}/restore`, b),
}

const INTERVALS = [[6, 'Every 6 hours'], [12, 'Every 12 hours'], [24, 'Daily'], [168, 'Weekly']] as const
const KEEPS = [7, 14, 30, 60]
const ABOUT = () => t('Encrypted, versioned copies of your chats, memory, vault and files.')
const targetsOf = (server: string): [BackupTarget, string][] => [['local', `On ${server}`], ['external', 'External drive'], ['cloud', 'Cloud folder']]

/** What to do with a backup that was just restored. */
const restoredText = (dest: string, server: string, folder?: DataFolderState): string =>
  !folder ? t('Restored to {dest}. To use it, open this page on {server} itself.', { dest, server })
    : folder.fixed ? t('Restored to {dest}. To use it, set BOATHOUSE_DATA_ROOT to that folder and restart Tabs.', { dest })
      : t('Restored to {dest}. Your current data is unchanged. To switch to the restored data, choose Use this backup below.', { dest })

function Snapshots({ target, label, refreshKey, mode, server, folder, onRestored }: { target: BackupTarget; label: string; refreshKey: number; mode: BackupConfig['mode']; server: string; folder?: DataFolderState; onRestored(): void }) {
  const [snaps, setSnaps] = useState<BackupSnapshot[] | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [dest, setDest] = useState('')
  const [pp, setPp] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string; warnings?: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { backupApi.snapshots(target).then(setSnaps).catch(() => setSnaps([])) }, [target, refreshKey])
  if (!snaps?.length) return null
  const restore = async (s: BackupSnapshot) => {
    setBusy(true); setMsg(null)
    try { const r = await backupApi.restore({ target, snapshot: s.id, repo: s.repo, dest, ...(pp ? { passphrase: pp } : {}) }); setMsg({ ok: true, text: restoredText(r.dest, server, folder), warnings: r.warnings }); setPick(null); onRestored() }
    catch (e) { setMsg({ ok: false, text: errText(e) }) } finally { setBusy(false); setPp('') }
  }
  return (
    <div className="stack">
      <strong>{t('{label} snapshots', { label })}</strong>
      <ul className="stack">{snaps.map((s) => (
        <li key={`${s.repo}/${s.id}`} className="stack">
          <span className="row gap"><span>{new Date(s.at).toLocaleString(localeTag())}</span>{!s.current && <span className="badge">{t('From another install')}</span>}
            <Button onClick={() => { setPick(pick === s.id ? null : s.id); setDest(''); setPp('') }} size="sm">{t('Restore')}</Button></span>
          {pick === s.id && (
            <div className="card stack">
              <Field label={t('Restore into a new folder (absolute path)')}>
                {(id) => <input id={id} className="input mono" value={dest} placeholder={t('A new, empty folder')} spellCheck={false} onChange={(e) => setDest(e.target.value)} />}
              </Field>
              {(mode === 'passphrase' || !s.current) && (
                <Field label={t('Passphrase (optional)')}>{(id) => <input id={id} type="password" className="input" autoComplete="off" value={pp} onChange={(e) => setPp(e.target.value)} />}</Field>
              )}
              <span className="row gap">
                <Button onClick={() => void window.desktop.pickFolder().then((p) => { if (p) setDest(p) }).catch(() => {})} size="sm">{t('Choose folder')}</Button>
                <Button disabled={busy || !dest.startsWith('/')} loading={busy} onClick={() => void restore(s)} variant="primary" size="sm">{t('Restore here')}</Button>
              </span>
              <span className="hint desc">{t('The folder must be new or empty. Your live data is never overwritten.')}</span>
            </div>
          )}
        </li>
      ))}</ul>
      {msg && <Banner kind={msg.ok ? 'info' : 'error'}>{msg.text}</Banner>}
      {msg?.warnings?.map((w) => <Banner key={w} kind="warn">{w}</Banner>)}
    </div>
  )
}

/** What a run left out, by name. A long list starts closed. */
function LeftOut({ run }: { run: BackupRun }) {
  const left = run.left ?? [], more = (run.skipped ?? 0) - left.length
  if (!left.length) return null
  return (
    <details open={left.length <= 5}>
      <summary>{tn(run.skipped ?? left.length, '{n} file left out', '{n} files left out')}</summary>
      <ul className="stack">
        {left.map((f) => <li key={f.path} className="pre-wrap"><span className="mono">{f.path}</span> <span className="hint">{f.why === 'large' ? t('over 2 GB') : t('could not be read')}</span></li>)}
        {more > 0 && <li className="hint">{t('and {n} more', { n: more })}</li>}
      </ul>
    </details>
  )
}

/** Settings > Apps > Backup: turn encrypted backups on, pick where they go, run/verify, restore. */
export function BackupView({ setting }: { plugin: AppRow; onChanged(): void; setting?: string }) {
  const { instance } = useApp()
  const server = instance?.name ?? 'the server' // backups are written by the server, to its disk
  const [st, setSt] = useState<BackupState | null>(null)
  const [cfg, setCfg] = useState<BackupConfig | null>(null)
  const [pass, setPass] = useState('')
  const [confirm, setConfirm] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tick, setTick] = useState(0)
  const setFolder = (folder?: DataFolderState) => setSt((s) => s && { ...s, folder })
  const load = useCallback(() => backupApi.get().then((s) => { setSt(s); setCfg(s.config); setTick((t) => t + 1) }).catch((e) => setErr(errText(e))), [])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => { setPass(''); setConfirm('') }, [])
  if (!st || !cfg) return <Sec title={t('Backups')} setting={setting}>{err ? <Banner kind="error" onRetry={() => { setErr(null); void load() }}>{err}</Banner> : <SettingRow label={t('Back up my data')} desc={ABOUT()}><Switch label={t('Back up my data')} checked={false} disabled onChange={() => {}} /></SettingRow>}</Sec>

  const pw = cfg.mode === 'passphrase'
  const mismatch = !!confirm && pass !== confirm
  const passOk = !(pw && cfg.enabled) || (pass.length >= 8 && pass === confirm)
  const act = async (fn: () => Promise<string | void>) => {
    setBusy(true); setErr(null); setNote(null)
    try { const m = await fn(); if (m) setNote(m) } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  const save = () => act(async () => {
    const s = await backupApi.save({ ...cfg, ...(pw && pass ? { passphrase: pass } : {}) })
    setPass(''); setConfirm(''); setSt(s); setCfg(s.config)
    return 'Saved.'
  })
  // On opens the form, which Save applies. Off has no form left to save, so it applies at once.
  const turn = (on: boolean) => { if (on || !st.config.enabled) setCfg({ ...cfg, enabled: on }); else void act(async () => { const s = await backupApi.save({ ...st.config, enabled: false }); setSt(s); setCfg(s.config) }) }
  const set = (p: Partial<BackupConfig>) => setCfg({ ...cfg, ...p })
  const setTargets = (p: Partial<BackupConfig['targets']>) => setCfg({ ...cfg, targets: { ...cfg.targets, ...p } })
  const ext = cfg.targets.external?.volume ?? ''
  const cloud = cfg.targets.cloud?.path ?? ''

  return (
    <Sec title={t('Backups')} setting={setting}>
      {err && <Banner kind="error" onDismiss={() => setErr(null)}>{err}</Banner>}
      {st.folder && <FolderNotice folder={st.folder} onChange={setFolder} />}
      <div className="stack gap-3">
        <SettingRow label={t('Back up my data')} desc={ABOUT()}><Switch label={t('Back up my data')} checked={cfg.enabled} disabled={busy} onChange={turn} /></SettingRow>
        {cfg.enabled && <>
          {(st.keychain !== false || !pw) && <SettingRow label={t('Protect backups with')}>
            {(id) => <select id={id} className="select" value={cfg.mode} onChange={(e) => set({ mode: e.target.value as BackupConfig['mode'] })}>
              {st.keychain !== false && <option value="keychain">{t('Keychain on {server}', { server })}</option>}<option value="passphrase">{t('Passphrase')}</option></select>}
          </SettingRow>}
          {!pw && <Banner kind="warn">{t('With the keychain, you can\'t open these backups if {server} is lost, so a passphrase is safer.', { server })}</Banner>}
          {pw && (
            <>
              <SettingRow label={t('Passphrase (8+ characters)')} desc={t('Keep it safe: without it, a restore on a new computer cannot open the backup.')}>{(id) => <input id={id} type="password" className="input" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} />}</SettingRow>
              <SettingRow label={t('Confirm passphrase')}>{(id) => <input id={id} type="password" className="input" autoComplete="new-password" aria-invalid={mismatch} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</SettingRow>
              {mismatch && <div className="error-text" role="alert">{t('Does not match')}</div>}
            </>
          )}
          <SettingRow label={t('How often')}>
            {(id) => <select id={id} className="select" value={cfg.intervalHours} onChange={(e) => set({ intervalHours: Number(e.target.value) })}>{INTERVALS.map(([h, l]) => <option key={h} value={h}>{l}</option>)}</select>}
          </SettingRow>
          <SettingRow label={t('Backups to keep')}>
            {(id) => <select id={id} className="select" value={cfg.keep} onChange={(e) => set({ keep: Number(e.target.value) })}>{[...new Set([...KEEPS, cfg.keep])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}</option>)}</select>}
          </SettingRow>
          <SettingRow label={t('Folder on {server}', { server })} desc={cfg.targets.local.path} />
          <SettingRow label={t('External drive')}>
            {(id) => <select id={id} className="select" value={ext} onChange={(e) => setTargets({ external: e.target.value ? { volume: e.target.value } : undefined })}>
              <option value="">{t('None')}</option>{st.volumes.map((v) => <option key={v.path} value={v.path}>{v.name}</option>)}</select>}
          </SettingRow>
          <SettingRow label={t('Cloud folder')} desc={t('iCloud, Dropbox, Drive or OneDrive.')}>
            {(id) => <select id={id} className="select" value={cloud} onChange={(e) => setTargets({ cloud: e.target.value ? { path: e.target.value } : undefined })}>
              <option value="">{t('None')}</option>{st.cloudFolders.map((v) => <option key={v.path} value={v.path}>{v.name}</option>)}</select>}
          </SettingRow>
          <span className="row gap end">
            {note && <span className="badge ok" role="status">{note}</span>}
            <Button disabled={busy || !st.config.enabled} variant="ghost" onClick={() => void act(async () => { const r = await backupApi.verify(); await load(); if (!r.ok) throw new Error(r.message); return r.message })}>{t('Verify')}</Button>
            <Button disabled={busy || st.running || !st.config.enabled} onClick={() => void act(async () => { const r = await backupApi.run(); setSt({ ...st, lastRuns: r.lastRuns }); setTick((t) => t + 1); const bad = Object.values(r.lastRuns).find((x) => x.status === 'error'); if (bad) throw new Error(bad.message || t('The backup failed.')); return 'Backup finished.' })}>{t('Back up now')}</Button>
            <Button disabled={busy || !passOk} loading={busy} onClick={() => void save()} variant="primary">{t('Save')}</Button>
          </span>
        </>}
      </div>
      {(st.config.enabled || Object.keys(st.lastRuns).length > 0) && <div className="stack">
        <strong>{t('Last run')}</strong>
        {targetsOf(server).map(([t, l]) => { const r = st.lastRuns[t]; return (
          <div key={t} className="stack gap-1"><span className="row gap"><span>{l}</span>{r ? <><span className={`badge ${r.status !== 'ok' ? 'bad' : r.left?.length || r.message ? 'warn' : 'ok'}`}>{r.status}</span><span className="hint">{formatRelative(r.at, Date.now())}{r.message ? ` - ${r.message}` : ''}</span></> : <span className="hint">{tl('never')}</span>}</span>{r && <LeftOut run={r} />}</div>
        ) })}
      </div>}
      {targetsOf(server).map(([t, l]) => <Snapshots key={t} target={t} label={l} refreshKey={tick} mode={st.config.mode} server={server} folder={st.folder} onRestored={() => void backupApi.get().then((s) => setFolder(s.folder)).catch(() => {})} />)}
      {st.folder && <DataFolders folder={st.folder} onChange={setFolder} />}
    </Sec>
  )
}
BackupView.showWhenNotReady = true
