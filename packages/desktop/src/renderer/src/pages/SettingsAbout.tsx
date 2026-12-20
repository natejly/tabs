import type { CliCommandStatus } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText } from '../api'
import { Button } from '../ui'
import notices from '../../../../../../THIRD_PARTY_NOTICES.md?raw'
import { parseNotices } from '../lib/notices'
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

/** Settings > About: the app version and the open source licenses (THIRD_PARTY_NOTICES.md, bundled). No manual update check: the packaged app checks for updates by itself at launch. */
export function AboutPage() {
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => { window.desktop.appVersion?.().then(setVersion).catch(() => {}) }, [])
  return (
    <>
    <Sec title="App">
      <SettingRow setting="about.version" label="Version">
        <span className="set-value">{version ?? 'Unknown'}</span>
      </SettingRow>
    </Sec>
    <Sec title="Tools">
      <CliRow />
      <DatabaseRow />
    </Sec>
    <Sec title="Legal">
      <SettingRow setting="about.licenses" label="Open source licenses" desc="Third-party code and design Tabs builds on." block>
        <div className="notices">
          {NOTICES.map((n) => (
            <details key={n.name}>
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
