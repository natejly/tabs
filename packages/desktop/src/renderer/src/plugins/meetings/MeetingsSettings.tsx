import { DEFAULT_MEETING_PREFS, DEFAULT_OVERLAY_SETTINGS, type MeetingPrefs, type OverlaySettings, type OverlayShortcutKey } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api, errText } from '../../api'
import { useApp } from '../../context'
import { audioInputs } from './lib/captureSlot'
import { prefs } from './lib/prefs'
import { Sec } from '../../pages/common'
import { ShortcutField } from '../../pages/ShortcutField'
import { SettingRow } from '../../pages/settingRow'
import { Button, Field, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'
import { macHost } from '../../../../shared/platformWords'

const SWITCHES: { key: 'summary' | 'liveExpand' | 'liveAnswers' | 'diarize' | 'autoAnswer'; label: string; hint?: string }[] = [
  { key: 'summary', get label() { return t('Write enhanced notes when a meeting ends') } },
  { key: 'liveExpand', get label() { return t('Expand notes live') } },
  { key: 'liveAnswers', get label() { return t('Live answers from my documents') } },
  { key: 'diarize', get label() { return t('Label speakers') }, get hint() { return t('Needs the Small (English, speaker turns) whisper model.') } },
  { key: 'autoAnswer', get label() { return t('Answer questions automatically') }, get hint() { return t('The assist overlay answers questions it hears from the other side.') } },
]
const PAUSES = [400, 500, 600, 700, 800, 1000]
const SHORTCUTS: { key: OverlayShortcutKey; label: string }[] = [
  { key: 'toggle', get label() { return t('Show overlay') } }, { key: 'say', get label() { return t('What should I say') } }, { key: 'screen', get label() { return t('Ask about my screen') } },
]

/** The Meetings app's preferences. Per device (localStorage), not synced to the server. */
export function MeetingsSettings() {
  const { agents, navigate } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [agent, setAgent] = useState(() => prefs.get('meetings.defaultAgent') ?? (bots.find((a) => a.isMain) ?? bots[0])?.id ?? '')
  const [mic, setMic] = useState(prefs.get('meetings.micDevice') ?? '')
  const [sys, setSys] = useState(prefs.get('meetings.systemDevice') ?? '')
  const [suggest, setSuggest] = useState(prefs.suggest())
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([])
  useEffect(() => { void audioInputs().then(setDevices) }, [])
  const [mp, setMp] = useState<MeetingPrefs>(DEFAULT_MEETING_PREFS)
  const [cls, setCls] = useState('')
  useEffect(() => { if (mp.questionCheck === 'local') api.meetingClassifier().then((r) => setCls(r.message)).catch(() => setCls('')); else setCls('') }, [mp.questionCheck])
  const [perr, setPerr] = useState<string | null>(null)
  useEffect(() => { api.meetingPrefs().then(setMp).catch((e) => setPerr(errText(e))) }, [])
  const savePrefs = async (patch: Partial<MeetingPrefs>) => {
    setMp((x) => ({ ...x, ...patch })); setPerr(null)
    try { setMp(await api.setMeetingPrefs(patch)) } catch (e) { setPerr(errText(e)); api.meetingPrefs().then(setMp).catch(() => {}) }
  }
  const ov = window.desktop?.meetings?.overlay
  const [os, setOs] = useState<OverlaySettings | null>(null)
  const [oerr, setOerr] = useState<string | null>(null)
  useEffect(() => { ov?.getSettings().then(setOs).catch(() => {}) }, [ov])
  const saveOverlay = async (patch: Partial<OverlaySettings>) => {
    setOerr(null)
    const r = await ov!.setSettings(patch).catch((e) => ({ ok: false as const, error: errText(e) }))
    if (r.ok) setOs(r.settings); else setOerr(errText(r.error))
  }
  const saveShortcut = (key: OverlayShortcutKey, accel: string) => saveOverlay({ [key]: accel })
  const dev = (value: string, set: (v: string) => void, key: 'meetings.micDevice' | 'meetings.systemDevice', none: string) => (id: string) => (
    <select id={id} value={value} onChange={(e) => { set(e.target.value); prefs.set(key, e.target.value) }}>
      <option value="">{none}</option>
      {devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
    </select>
  )
  return (
    <Sec title={t('Preferences')}>
      <Field label={t('Default Bot for meeting notes')}>
        {(id) => <select id={id} value={agent} onChange={(e) => { setAgent(e.target.value); prefs.set('meetings.defaultAgent', e.target.value) }}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      </Field>
      <SettingRow label={t('Transcription')} desc={macHost() ? t('Meetings use a downloaded speech model. Apple speech is for dictation only.') : t('Meetings use a downloaded speech model.')}>
        <Button size="sm" onClick={() => navigate('settings:voice#voice.models')}>{t('Open Voice')}</Button>
      </SettingRow>
      {SWITCHES.map((s) => (
        <div className="field" key={s.key}>
          <div className="row gap-3">
            <div className="grow stack">
              <span className="item-title">{s.label}</span>
              {s.hint && <span className="hint desc">{s.hint}</span>}
            </div>
            <Switch checked={mp[s.key]} label={s.label} onChange={(v) => void savePrefs({ [s.key]: v })} />
          </div>
        </div>
      ))}
      <Field label={t('Overlay pause before answering')}>
        {(id) => (
          <>
            <select id={id} value={mp.fastSilenceMs} onChange={(e) => void savePrefs({ fastSilenceMs: Number(e.target.value) })}>{PAUSES.map((n) => <option key={n} value={n}>{t('{n} ms', { n })}</option>)}</select>
            <span className="hint desc">{t('How long the other side must pause before the overlay hears a question. Lower is faster but cuts more mid-sentence. Applies from the next meeting.')}</span>
          </>
        )}
      </Field>
      <Field label={t('Check questions before answering')}>
        {(id) => (
          <>
            <select id={id} value={mp.questionCheck} onChange={(e) => void savePrefs({ questionCheck: e.target.value as MeetingPrefs['questionCheck'] })}>
              <option value="off">{t('Off')}</option>
              <option value="local">{t('On this Mac')}</option>
              <option value="openai">{t('Background model (higher accuracy)')}</option>
            </select>
            <span className="hint desc">{mp.questionCheck === 'openai' ? t('Asks the Background model (Settings > Models) whether the line is a question for you.') : mp.questionCheck === 'local' ? 'Drops rhetorical questions and stray question marks, and catches indirect asks like "walk me through the plan". Nothing leaves this Mac.' + (cls ? ` ${cls}.` : '') : t('Every line that looks like a question gets an answer.')}</span>
          </>
        )}
      </Field>
      {os && SHORTCUTS.map((s, i) => (
        <Field key={s.key} label={`${s.label} shortcut`} error={i === SHORTCUTS.length - 1 ? oerr : null}>
          {(id) => <ShortcutField id={id} value={os[s.key]} defaultValue={DEFAULT_OVERLAY_SETTINGS[s.key]} ariaLabel={`${s.label} shortcut`} onChange={(a) => void saveShortcut(s.key, a)} />}
        </Field>
      ))}
      {os && (
        <div className="field">
          <div className="row gap-3">
            <div className="grow stack">
              <span className="item-title">{t('Hide overlay from screen share')}</span>
              <span className="hint">{t('Off: the overlay is a normal window and shows up in screen shares and recordings. Don\'t use this in interviews or exams that ban AI help. Some capture tools can still see it.')}</span>
            </div>
            <Switch checked={os.hideFromShare} label={t('Hide overlay from screen share')} onChange={(v) => void saveOverlay({ hideFromShare: v })} />
          </div>
        </div>
      )}
      <Field label={t('Microphone')}>{dev(mic, setMic, 'meetings.micDevice', 'Default microphone')}</Field>
      <Field label={t('System audio device')}>{dev(sys, setSys, 'meetings.systemDevice', 'None')}</Field>
      <p className="hint desc">{t('To hear the other side on a Mac without the audio helper, install a virtual audio device such as BlackHole or Loopback yourself, route your output through it, and pick it above. Tabs installs nothing.')}</p>
      <div className="field">
        <div className="row gap-3">
          <div className="grow stack">
            <span className="item-title">{t('Suggest taking notes')}</span>
            <span className="hint desc">{t('Shows a banner when a calendar meeting is about to start. It never records by itself.')}</span>
          </div>
          <Switch checked={suggest} label={t('Suggest taking notes')} onChange={(v) => { setSuggest(v); prefs.setSuggest(v) }} />
        </div>
      </div>
      <p className="hint desc">{t('Audio goes to whisper.cpp on the server host, with the speech model picked in Settings > Voice. Transcripts are stored there too.')}</p>
    </Sec>
  )
}
