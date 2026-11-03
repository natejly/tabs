import { DEFAULT_MEETING_PREFS, DEFAULT_OVERLAY_SETTINGS, type MeetingPrefs, type OverlaySettings, type OverlayShortcutKey, type VoiceInfo } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, voiceInfo } from '../../api'
import { useApp } from '../../context'
import { audioInputs } from '../../lib/meetings/captureSlot'
import { prefs } from '../../lib/meetings/prefs'
import { Sec } from '../../pages/common'
import { ShortcutField } from '../../pages/SettingsVoice'
import { Field, Switch } from '../../ui'
import { ModelField } from '../../components/ModelSelect'
import { TranscriberFields } from '../../components/TranscriberFields'

const SWITCHES: { key: 'summary' | 'liveExpand' | 'liveAnswers' | 'diarize' | 'autoAnswer'; label: string; hint?: string }[] = [
  { key: 'summary', label: 'Write enhanced notes when a meeting ends' },
  { key: 'liveExpand', label: 'Expand notes live' },
  { key: 'liveAnswers', label: 'Live answers from my documents' },
  { key: 'diarize', label: 'Label speakers', hint: 'Needs the Small (English, speaker turns) whisper model.' },
  { key: 'autoAnswer', label: 'Answer questions automatically', hint: 'The assist overlay answers questions it hears from the other side.' },
]
const PAUSES = [400, 500, 600, 700, 800, 1000]
const SHORTCUTS: { key: OverlayShortcutKey; label: string }[] = [
  { key: 'toggle', label: 'Show overlay' }, { key: 'say', label: 'What should I say' }, { key: 'screen', label: 'Ask about my screen' },
]

/** Settings > General > Meetings. Per device (localStorage), not synced to the server. */
export function MeetingsSettings() {
  const { agents } = useApp()
  const bots = agents.filter((a) => a.kind === 'bot')
  const [agent, setAgent] = useState(() => prefs.get('meetings.defaultAgent') ?? (bots.find((a) => a.isMain) ?? bots[0])?.id ?? '')
  const [mic, setMic] = useState(prefs.get('meetings.micDevice') ?? '')
  const [sys, setSys] = useState(prefs.get('meetings.systemDevice') ?? '')
  const [suggest, setSuggest] = useState(prefs.suggest())
  const [devices, setDevices] = useState<{ id: string; label: string }[]>([])
  useEffect(() => { void audioInputs().then(setDevices) }, [])
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const refresh = useCallback(() => { voiceInfo().then(setInfo).catch(() => {}) }, [])
  useEffect(refresh, [refresh])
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
    <Sec title="Preferences">
      <Field label="Default Bot for meeting notes">
        {(id) => <select id={id} value={agent} onChange={(e) => { setAgent(e.target.value); prefs.set('meetings.defaultAgent', e.target.value) }}>{bots.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      </Field>
      <TranscriberFields info={info} setInfo={setInfo} refresh={refresh} />
      <Field label="Notes model" error={perr}>
        {(id) => <ModelField id={id} value={mp.notesModel} none="Same as reviewer model" onChange={(v) => void savePrefs({ notesModel: v })} />}
      </Field>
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
      <Field label="Overlay pause before answering">
        {(id) => (
          <>
            <select id={id} value={mp.fastSilenceMs} onChange={(e) => void savePrefs({ fastSilenceMs: Number(e.target.value) })}>{PAUSES.map((n) => <option key={n} value={n}>{n} ms</option>)}</select>
            <span className="hint desc">How long the other side must pause before the overlay hears a question. Lower is faster but cuts more mid-sentence. Applies from the next meeting.</span>
          </>
        )}
      </Field>
      <Field label="Check questions before answering">
        {(id) => (
          <>
            <select id={id} value={mp.questionCheck} onChange={(e) => void savePrefs({ questionCheck: e.target.value as MeetingPrefs['questionCheck'] })}>
              <option value="off">Off</option>
              <option value="local">On this Mac</option>
              <option value="openai">OpenAI (higher accuracy)</option>
            </select>
            <span className="hint desc">{mp.questionCheck === 'openai' ? 'Sends the question line and the line before it to OpenAI. Needs an OpenAI key; without one, no check runs.' : mp.questionCheck === 'local' ? 'Drops rhetorical questions and stray question marks, and catches indirect asks like "walk me through the plan". Nothing leaves this Mac.' + (cls ? ` ${cls}.` : '') : 'Every line that looks like a question gets an answer.'}</span>
          </>
        )}
      </Field>
      <Field label="Answer model">
        {(id) => <ModelField id={id} value={mp.assistModel} none="Fastest" onChange={(v) => void savePrefs({ assistModel: v })} />}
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
              <span className="item-title">Hide overlay from screen share</span>
              <span className="hint">Off: the overlay is a normal window and shows up in screen shares and recordings. Don't use this in interviews or exams that ban AI help. Some capture tools can still see it.</span>
            </div>
            <Switch checked={os.hideFromShare} label="Hide overlay from screen share" onChange={(v) => void saveOverlay({ hideFromShare: v })} />
          </div>
        </div>
      )}
      <Field label="Microphone">{dev(mic, setMic, 'meetings.micDevice', 'Default microphone')}</Field>
      <Field label="System audio device">{dev(sys, setSys, 'meetings.systemDevice', 'None')}</Field>
      <p className="hint desc">To hear the other side on a Mac without the audio helper, install a virtual audio device such as BlackHole or Loopback yourself, route your output through it, and pick it above. Boathouse installs nothing.</p>
      <div className="field">
        <div className="row gap-3">
          <div className="grow stack">
            <span className="item-title">Suggest taking notes</span>
            <span className="hint desc">Shows a banner when a calendar meeting is about to start. It never records by itself.</span>
          </div>
          <Switch checked={suggest} label="Suggest taking notes" onChange={(v) => { setSuggest(v); prefs.setSuggest(v) }} />
        </div>
      </div>
      <p className="hint desc">Audio goes to the transcription engine chosen in Settings (local whisper.cpp by default, OpenAI if you pick it) and transcripts are stored on the server host.</p>
    </Sec>
  )
}
