import { SETTINGS_PATHS, CODE_NOTIFY_HOW_LABELS, CODE_NOTIFY_HOWS, codeNotifyHow, CODE_NOTIFY_LABELS, CODE_NOTIFY_MODES, codeNotifyMode, type CodeNotifyMode } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Select } from '../../ui'
import { schemaPatch } from '../SchemaSettings'
import { t } from '../../../../shared/i18n'

const OPTIONS = CODE_NOTIFY_MODES.map((value) => ({ value, label: CODE_NOTIFY_LABELS[value] }))

/** When a coding session tells the owner: system notification, push to the phone. Stored as the plugin's `notify` setting (owner only, like the rest of the plugin's settings). */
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
  const [report, setReport] = useState('bot')
  useEffect(() => { void api.settings().then((s) => setReport(s.plugins?.['claude-code']?.codingReportTo === 'none' ? 'none' : 'bot')).catch(() => {}) }, [])
  const setRep = async (v: string) => {
    setErr(null)
    const was = report
    setReport(v)
    try { await api.patchSettings(schemaPatch('claude-code', 'codingReportTo', v)) } catch (e) { setReport(was); setErr(errText(e)) }
  }
  const [how, setHow] = useState('both')
  const [toast, setToast] = useState(false)
  useEffect(() => { void api.settings().then((s) => { setHow(codeNotifyHow(s.plugins?.['claude-code']?.notifyHow)); setToast(s.plugins?.['claude-code']?.notifyToast === true) }).catch(() => {}) }, [])
  const setPref = async (key: 'notifyHow' | 'notifyToast', v: string | boolean) => {
    setErr(null)
    const was = { how, toast }
    if (key === 'notifyHow') setHow(String(v)); else setToast(v === true)
    try { await api.patchSettings(schemaPatch('claude-code', key, v)) } catch (e) { setHow(was.how); setToast(was.toast); setErr(errText(e)) }
  }
  return (
    <section className="stack gap-3" aria-label={t('Notifications')}>
      <h3 className="code-group">{t('Notifications')}</h3>
      <SettingRow setting="coding.notify" label={t('Notify me about coding sessions')} desc={`A system notification on this Mac and a push to your phone. Never on this Mac while you are looking at that session's tab (your phone still gets its push). Pending approvals always notify you, as set in ${SETTINGS_PATHS.phoneAlerts}.`}>
        <Select label={t('Notify me about coding sessions')} value={mode} options={OPTIONS} onChange={(v) => void set(v as CodeNotifyMode)} />
      </SettingRow>
      <SettingRow setting="coding.notify-how" label={t('How to tell me')} desc={t('On this Mac: a system banner, a sound, or both.')}>
        <Select label={t('How to tell me')} value={how} options={CODE_NOTIFY_HOWS.map((value) => ({ value, label: CODE_NOTIFY_HOW_LABELS[value] }))} onChange={(v) => void setPref('notifyHow', v)} />
      </SettingRow>
      <SettingRow setting="coding.notify-toast" label={t('Toast instead of a banner while Tabs is in front')} desc={t('When you are in the app on another tab, a session that needs you, finishes or fails shows as a toast inside Tabs. Off: the system banner.')}>
        <Select label={t('Toast instead of a banner while Tabs is in front')} value={toast ? 'on' : 'off'} options={[{ value: 'off', label: t('Banner') }, { value: 'on', label: t('Toast') }]} onChange={(v) => void setPref('notifyToast', v === 'on')} />
      </SettingRow>
      <SettingRow setting="coding.report-to" label={t('When a coding session you started finishes')} desc={t('The Bot that hosts it says in a sentence or two what the session found and what is left. This is one Bot turn.')}>
        <Select label={t('When a coding session you started finishes')} value={report} options={[{ value: 'bot', label: t('Tell the Bot in its chat') }, { value: 'none', label: t('Don\'t') }]} onChange={(v) => void setRep(v)} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </section>
  )
}
