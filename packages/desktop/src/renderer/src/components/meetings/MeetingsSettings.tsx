import { useEffect, useState } from 'react'
import { useApp } from '../../context'
import { audioInputs } from '../../lib/meetings/captureSlot'
import { prefs } from '../../lib/meetings/prefs'
import { Sec } from '../../pages/common'
import { Field, Switch } from '../../ui'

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
      <Field label="Microphone">{dev(mic, setMic, 'meetings.micDevice', 'Default microphone')}</Field>
      <Field label="System audio device">{dev(sys, setSys, 'meetings.systemDevice', 'None')}</Field>
      <p className="hint">To hear the other side on a Mac without the audio helper, install a virtual audio device such as BlackHole or Loopback yourself, route your output through it, and pick it above. Boathouse installs nothing.</p>
      <div className="field">
        <div className="row gap-3">
          <div className="grow stack">
            <span className="item-title">Suggest taking notes</span>
            <span className="hint">Shows a banner when a calendar meeting is about to start. It never records by itself.</span>
          </div>
          <Switch checked={suggest} label="Suggest taking notes" onChange={(v) => { setSuggest(v); prefs.setSuggest(v) }} />
        </div>
      </div>
      <p className="hint">Audio goes to the transcription engine chosen in Settings (local whisper.cpp by default, OpenAI if you pick it) and transcripts are stored on the server host.</p>
    </Sec>
  )
}
