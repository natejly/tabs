import type { CliCommandStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { UPDATE_CHANNELS, type UpdateChannel } from '@boathouse/protocol'
import { notifyError, useApp } from '../context'
import { updateLine, useDesktopUpdate } from '../lib/updates'
import { Banner, Button, Select } from '../ui'
import { MANAGED_NOTICE, useManaged } from '../lib/managed'
import notices from '../../../../../../THIRD_PARTY_NOTICES.md?raw'
import { filterNotices, parseNotices } from '../lib/notices'
import { Sec } from './common'
import { SettingRow } from './settingRow'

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
    <SettingRow setting="about.cli" label="tabs command" desc={`${state}${st.needsNode ? ' It needs Node 22 on your PATH.' : ''} Open folders and start sessions from a terminal: tabs . or tabs thread start.${msg ? ` ${msg}` : ''}`}>
      {() => (
        <>
          {st.available && !st.foreign && (!st.installed || !st.current) && <Button type="button" onClick={() => void run(cli.install, 'Installed.')}>{st.installed ? 'Reinstall' : 'Install'}</Button>}
          {st.installed && !st.onPath && <Button type="button" onClick={() => void run(cli.addToPath, 'Added to your shell startup file. Open a new terminal.')}>Add to PATH</Button>}
          {st.installed && <Button type="button" variant="ghost" onClick={() => void run(cli.uninstall, 'Removed.')}>Remove</Button>}
        </>
      )}
    </SettingRow>
  )
}

/** Free space inside the database file, and a button that gives it back (the same as `tabs doctor --fix`). */
function DatabaseRow() {
  const [s, setS] = useState<Awaited<ReturnType<typeof api.dbStorage>> | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const load = useCallback(() => { void api.dbStorage().then(setS).catch(() => {}) }, [])
  useEffect(load, [load])
  if (!s) return null
  const reclaim = async () => { setBusy(true); setMsg(null); try { const r = await api.dbReclaim(); setMsg(`${fmt(r.reclaimedBytes)} given back.`) } catch (e) { setMsg(errText(e)) } finally { setBusy(false); load() } }
  return (
    <SettingRow setting="about.database" label="Database space" desc={`${fmt(s.bytes)} on disk; ${fmt(s.reclaimableBytes)} of it is empty and can be given back.${s.suggested ? ' Worth doing.' : ''} Compacting pauses Tabs for a moment, so do it while no sessions run.${msg ? ` ${msg}` : ''}`}>
      {() => <Button type="button" disabled={busy || s.reclaimableBytes === 0} onClick={() => void reclaim()}>{busy ? 'Compacting…' : 'Reclaim'}</Button>}
    </SettingRow>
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
    <SettingRow setting="about.version" label="Version">
      <span className="set-value">{version ?? 'Unknown'}</span>
    </SettingRow>
    <SettingRow setting="about.update" label="Check for updates" desc={updateLine(s)}>
      {up ? (
        <>
          {s?.phase === 'available' && <Button type="button" variant="primary" onClick={() => void run(up.download)}>Download</Button>}
          {s?.phase === 'ready' && <Button type="button" variant="primary" onClick={() => void up.install()}>Restart</Button>}
          <Button type="button" disabled={busy || s?.phase === 'checking' || s?.phase === 'downloading'} onClick={() => void run(up.check)}>Check for updates</Button>
        </>
      ) : null}
    </SettingRow>
    <SettingRow setting="about.channel" label="Update track" desc="Stable gets releases once they are ready. Nightly gets prereleases first and can break. Moving back to Stable waits for the next stable release.">
      {(id) => <Select id={id} label="Update track" value={channel} options={UPDATE_CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] }))} onChange={(v) => void patchSettings({ updateChannel: v as UpdateChannel }).then(() => up?.check()).catch(notifyError)} />}
    </SettingRow>
    </>
  )
}

/** Settings > About: the version and updates, the tabs command, the database, links back to Get started and the phone pairing, and the searchable open source licenses (THIRD_PARTY_NOTICES.md, bundled). */
export function AboutPage() {
  const { setPage } = useApp()
  const [version, setVersion] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const managed = useManaged()
  useEffect(() => { window.desktop.appVersion?.().then(setVersion).catch(() => {}) }, [])
  const shown = filterNotices(NOTICES, q)
  return (
    <>
    {managed.managed && <Banner kind="info">{managed.organization ? `This Mac is managed by ${managed.organization}. ${MANAGED_NOTICE}` : `This Mac is managed by an organization. ${MANAGED_NOTICE}`}</Banner>}
    <Sec title="App">
      <UpdateRows version={version} />
      <SettingRow setting="about.links" label="Welcome and privacy" desc="Tabs keeps chats, files and keys on your computer. Only what you send to a model provider you picked leaves it. The iPhone app pairs with this Mac from Connections.">
        <Button type="button" onClick={() => setPage('general')}>Get started</Button>
        <Button type="button" onClick={() => setPage('connections')}>Pair a phone</Button>
      </SettingRow>
    </Sec>
    <Sec title="Tools">
      <CliRow />
      <DatabaseRow />
    </Sec>
    <Sec title="Legal">
      <SettingRow setting="about.licenses" label="Open source licenses" desc="Third-party code and design Tabs builds on." block>
        <input type="search" className="notices-search" aria-label="Search licenses" placeholder="Search by package or license" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="notices">
          {shown.length === 0 && <span className="hint">No license matches.</span>}
          {shown.map((n) => (
            <details key={n.name} open={q.trim() !== '' && shown.length === 1}>
              <summary>{n.name}</summary>
              <pre>{n.body}</pre>
            </details>
          ))}
        </div>
      </SettingRow>
    </Sec>
    </>
  )
}
