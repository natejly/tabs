import { CODE_NOTIFY_HOW_LABELS, CODE_NOTIFY_HOWS, codeNotifyHow, CODE_NOTIFY_LABELS, CODE_NOTIFY_MODES, codeNotifyMode, type CodeNotifyMode } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { SettingRow } from '../../pages/settingRow'
import { Banner, Select } from '../../ui'
import { schemaPatch } from '../SchemaSettings'
import { t } from '../../../../shared/i18n'

const OPTIONS = CODE_NOTIFY_MODES.map((value) => ({ value, label: CODE_NOTIFY_LABELS[value] }))
export const ALERT_STYLES = [
  ...CODE_NOTIFY_HOWS.map((value) => ({ value: value as string, label: CODE_NOTIFY_HOW_LABELS[value] })),
  ...CODE_NOTIFY_HOWS.map((value) => ({ value: `${value}+toast`, label: `Toast in Tabs, else ${CODE_NOTIFY_HOW_LABELS[value].toLowerCase()}` })),
]
export const splitAlert = (v: string): { how: string; toast: boolean } => ({ how: v.replace('+toast', ''), toast: v.endsWith('+toast') })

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
  // One control for how: the banner/sound choice, with or without an in-app toast while Tabs is in front (two stored settings).
  const [how, setHow] = useState('both')
  const [toast, setToast] = useState(false)
  useEffect(() => { void api.settings().then((s) => { setHow(codeNotifyHow(s.plugins?.['claude-code']?.notifyHow)); setToast(s.plugins?.['claude-code']?.notifyToast === true) }).catch(() => {}) }, [])
  const setStyle = async (value: string) => {
    setErr(null)
    const was = { how, toast }
    const next = splitAlert(value)
    setHow(next.how); setToast(next.toast)
    try {
      if (next.how !== was.how) await api.patchSettings(schemaPatch('claude-code', 'notifyHow', next.how))
      if (next.toast !== was.toast) await api.patchSettings(schemaPatch('claude-code', 'notifyToast', next.toast))
    } catch (e) { setHow(was.how); setToast(was.toast); setErr(errText(e)) }
  }
  return (
    <>
      <SettingRow setting="coding.notify" label={t('Coding session alerts')} desc={t('A banner here and a push to your phone. Approvals always notify.')}>
        <Select label={t('Coding session alerts')} value={mode} options={OPTIONS} onChange={(v) => void set(v as CodeNotifyMode)} />
      </SettingRow>
      <SettingRow setting="coding.notify-how" label={t('Alert style')} desc={t('A toast is a message inside Tabs, shown while it is in front.')}>
        <Select label={t('Alert style')} value={`${how}${toast ? '+toast' : ''}`} options={ALERT_STYLES} onChange={(v) => void setStyle(v)} />
      </SettingRow>
      <SettingRow setting="coding.report-to" label={t('When your session finishes')} desc={t('The Bot says what it found, in one short turn.')}>
        <Select label={t('When your session finishes')} value={report} options={[{ value: 'bot', label: t('Tell the Bot in its chat') }, { value: 'none', label: t('Don\'t') }]} onChange={(v) => void setRep(v)} />
      </SettingRow>
      {err && <Banner kind="error">{err}</Banner>}
    </>
  )
}
