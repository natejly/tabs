import type { CliCommandStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { UPDATE_CHANNELS, type UpdateChannel } from '@boathouse/protocol'
import { notifyError, useApp } from '../context'
import { updateLine, useDesktopUpdate } from '../lib/updates'
import { Button, Select, Switch } from '../ui'
import notices from '../../../../../../THIRD_PARTY_NOTICES.md?raw'
import { filterNotices, parseNotices } from '../lib/notices'
import { Sec } from './common'
import { SettingRow } from './settingRow'
import { t } from '../../../shared/i18n'

const NOTICES = parseNotices(notices)

const fmt = (n: number): string => (n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : n >= 1 << 20 ? `${(n / (1 << 20)).toFixed(1)} MB` : `${Math.max(0, Math.round(n / 1024))} KB`)

/** The `tabs` launcher: installed or not, on PATH or shadowed, with Install, Remove and Add to PATH. */
function CliRow() {
  const cli = window.desktop.cliCommand
  const [st, setSt] = useState<CliCommandStatus | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void cli?.status().then(setSt).catch(() => {}) }, [cli])
  useEffect(load, [load])
  if (!cli || !st) return null
  const run = async (f: () => Promise<{ ok: boolean; error?: string }>, done: string) => { const r = await f().catch((e) => ({ ok: false, error: errText(e) })); setMsg(r.ok ? done : r.error ?? 'Failed'); load() }
  const state = !st.available ? 'This build has no tabs command.' : st.foreign ? `${st.path} is a different program; move it away to install.` : !st.installed ? 'Not installed.' : !st.current ? 'Installed, but it points at an old copy of the app. Install again.' : st.shadowedBy ? `Installed, but ${st.shadowedBy} comes first on your PATH.` : st.onPath ? `Installed at ${st.path}.` : `Installed at ${st.path}, which is not on your PATH.`
  return (
    <SettingRow setting="about.cli" label={t('tabs command')} desc={msg ?? `${state}${st.needsNode ? ' It needs Node 22 on your PATH.' : ''} Start sessions from a terminal with tabs.`}>
      {() => (
        <>
          {st.available && !st.foreign && (!st.installed || !st.current) && <Button type="button" onClick={() => void run(cli.install, 'Installed.')}>{st.installed ? t('Reinstall') : t('Install')}</Button>}
          {st.installed && !st.onPath && <Button type="button" onClick={() => void run(cli.addToPath, 'Added to your shell startup file. Open a new terminal.')}>{t('Add to PATH')}</Button>}
          {st.installed && <Button type="button" variant="ghost" onClick={() => void run(cli.uninstall, 'Removed.')}>{t('Remove')}</Button>}
        </>
      )}
    </SettingRow>
  )
}

/** Settings > Advanced > Storage: free space inside the database file and a button that gives it back (`tabs doctor --fix`), and old tool output. */
export function DatabaseRows() {
  const { settings, patchSettings } = useApp()
  const [s, setS] = useState<Awaited<ReturnType<typeof api.dbStorage>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void api.dbStorage().then(setS).catch(() => {}) }, [])
  useEffect(load, [load])
  if (!s) return null
  const reclaim = async () => { setBusy(true); setMsg(null); try { const r = await api.dbReclaim(); setMsg(`${fmt(r.reclaimedBytes)} given back.`) } catch (e) { setMsg(errText(e)) } finally { setBusy(false); load() } }
  return (
    <>
    <SettingRow setting="about.database" label={t('Database space')} desc={msg ?? `${fmt(s.bytes)} used, ${fmt(s.reclaimableBytes)} can be freed. Tabs pauses while it does.`}>
      {() => <Button type="button" disabled={busy || s.reclaimableBytes === 0} onClick={() => void reclaim()}>{busy ? t('Compacting…') : t('Reclaim')}</Button>}
    </SettingRow>
    <SettingRow setting="about.old-tools" label={t('Delete old tool calls')} desc={t('After 1 GB, drop tool output from sessions idle 30 days.')}>
      {() => <Switch label={t('Delete old tool calls')} checked={settings.codeDeleteOldTools} onChange={(v) => void patchSettings({ codeDeleteOldTools: v })} />}
    </SettingRow>
    </>
  )
}

const CHANNEL_LABEL: Record<UpdateChannel, string> = { stable: 'Stable', nightly: 'Nightly' }

/** The app's own update: version, Check for updates with the outcome beside it, Download and Restart, and the Stable or Nightly track. */
function UpdateRows({ version }: { version: string | null }) {
  const { settings, patchSettings } = useApp()
  const up = window.desktop.updates
  const s = useDesktopUpdate()
  const [busy, setBusy] = useState(false)
  const channel: UpdateChannel = settings.updateChannel === 'nightly' ? 'nightly' : 'stable'
  const run = async (f?: () => Promise<unknown>) => { setBusy(true); try { await f?.() } catch (e) { notifyError(e) } finally { setBusy(false) } }
  return (
    <>
    <SettingRow setting="about.version" label={t('Version')}>
      <span className="set-value">{version ?? t('Unknown')}</span>
    </SettingRow>
    <SettingRow setting="about.update" label={t('Check for updates')} desc={updateLine(s)}>
      {up ? (
        <>
          {s?.phase === 'available' && <Button type="button" variant="primary" onClick={() => void run(up.download)}>{t('Download')}</Button>}
          {s?.phase === 'ready' && <Button type="button" variant="primary" onClick={() => void up.install()}>{t('Restart')}</Button>}
          <Button type="button" disabled={busy || s?.phase === 'checking' || s?.phase === 'downloading'} onClick={() => void run(up.check)}>{t('Check for updates')}</Button>
        </>
      ) : null}
    </SettingRow>
    <SettingRow setting="about.channel" label={t('Update track')} desc={t('Nightly gets new features first and can break.')}>
      {(id) => <Select id={id} label={t('Update track')} value={channel} options={UPDATE_CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))} onChange={(v) => void patchSettings({ updateChannel: v as UpdateChannel }).then(() => up?.check()).catch(notifyError)} />}
    </SettingRow>
    </>
  )
}

/** Settings > About: version and updates, the tabs command, privacy, and the searchable open source licenses (THIRD_PARTY_NOTICES.md, bundled). */
export function AboutPage() {
  const [version, setVersion] = useState<string | null>(null)
  const [q, setQ] = useState('')
  useEffect(() => { window.desktop.appVersion?.().then(setVersion).catch(() => {}) }, [])
  const shown = filterNotices(NOTICES, q)
  return (
    <>
    <Sec title={t('App')}>
      <UpdateRows version={version} />
      <SettingRow setting="about.links" label={t('Privacy')} desc={t('Your chats, files and keys are kept on your computer.')} />
      <CliRow />
    </Sec>
    <Sec title={t('Legal')}>
      <SettingRow setting="about.licenses" label={t('Open source licenses')} desc={t('Third-party code and design Tabs builds on.')} block>
        <div className="stack grow">
        <input type="search" className="notices-search" aria-label={t('Search licenses')} placeholder={t('Search by package or license')} value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="notices">
          {shown.length === 0 && <span className="hint">{t('No license matches.')}</span>}
          {shown.map((n) => (
            <details key={n.name} open={q.trim() !== '' && shown.length === 1}>
              <summary>{n.name}</summary>
              <pre>{n.body}</pre>
            </details>
          ))}
        </div>
        </div>
      </SettingRow>
    </Sec>
    </>
  )
}
