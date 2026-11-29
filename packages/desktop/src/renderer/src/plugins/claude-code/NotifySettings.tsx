import { SETTINGS_PATHS, CODE_NOTIFY_LABELS, CODE_NOTIFY_MODES, codeNotifyMode, type CodeNotifyMode } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Select } from '../../ui'
import { schemaPatch } from '../SchemaSettings'

const OPTIONS = CODE_NOTIFY_MODES.map((value) => ({ value, label: CODE_NOTIFY_LABELS[value] }))

/** When a coding session tells the owner: banner away from the app, toast in it, push to the phone. Stored as the plugin's `notify` setting (owner only, like the rest of the plugin's settings). */
export function NotifySettings() {
  const [mode, setMode] = useState<CodeNotifyMode>('all')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { void api.settings().then((s) => setMode(codeNotifyMode(s.plugins?.['claude-code']?.notify))).catch(() => {}) }, [])
  const set = async (v: CodeNotifyMode) => {
    setErr(null)
    const was = mode
    setMode(v)
    try { const s = await api.patchSettings(schemaPatch('claude-code', 'notify', v)); setMode(codeNotifyMode(s.plugins?.['claude-code']?.notify)) } catch (e) { setMode(was); setErr(errText(e)) }
  }
  return (
    <section className="stack gap-3" aria-label="Notifications">
      <h3 className="code-group">Notifications</h3>
      <SettingRow setting="coding.notify" label="Notify me about coding sessions" desc={`A banner when you are away from the app, a toast when you are in it, and a push to your phone. Never on this Mac while you are looking at that session's tab (your phone still gets its push). Pending approvals always notify you, as set in ${SETTINGS_PATHS.phoneAlerts}.`}>
        <Select label="Notify me about coding sessions" value={mode} options={OPTIONS} onChange={(v) => void set(v as CodeNotifyMode)} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}
