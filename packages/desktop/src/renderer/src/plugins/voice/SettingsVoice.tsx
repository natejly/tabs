import { DEFAULT_VOICE_SETTINGS, MAX_WPM, MIN_WPM, type LocalWhisperStatus, type MicStatus, type VoiceEngineChoice, type VoiceInfo, type VoiceModelMode, type VoiceSettings } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, voiceInfo } from '../../api'
import { acceleratorFrom, prettyAccelerator } from '../../lib/accelerator'
import { dictateLabel } from '../../lib/dictateHold'
import { sidebarKeyLabel, threadKeysLabel } from '../../lib/shortcuts'
import { speak, stopSpeaking } from '../../lib/speaker'
import { useVoiceSettings, vd } from './voiceApi'
import { ModelPicker } from '../../components/ModelPicker'
import { TranscriberFields } from '../../components/TranscriberFields'
import { LocalFallbackHint } from '../../components/LocalFallbacks'
import { Switch } from '../../ui'
import { useApp } from '../../context'
import { SettingRow, rowShown } from '../../pages/settingRow'
import { ShortcutField } from '../../pages/ShortcutField'
import type { Save } from '../../pages/common'

const MIC_LABEL: Record<MicStatus, string> = { granted: 'Allowed', denied: 'Not allowed', 'not-determined': 'Not asked', restricted: 'Blocked by your Mac' }
const PAUSES = [500, 700, 1000, 1500]
const OPENAI = 'openai:'
const NO_LOCAL: LocalWhisperStatus = { binary: null, brew: false, model: 'base.en', ready: false, models: [] }
const MODEL_MODES: { id: VoiceModelMode; label: string }[] = [{ id: 'auto', label: 'Automatic' }, { id: 'same', label: 'Same model as the Bot' }, { id: 'fast', label: 'Fastest' }]
/** Shown only for the non-default choices; Auto needs no explanation. */
const devModeHint = (m: VoiceModelMode): string | undefined => (m === 'auto' ? undefined : MODEL_HINT[m])
const MODEL_HINT: Record<VoiceModelMode, string> = {
  auto: 'Short turns use a small fast model, and everything else uses the Bot\'s own model.',
  same: 'Every spoken turn uses the Bot\'s own model.',
  fast: 'Every spoken turn uses a small fast model of the same provider.',
}
/** Settings > Voice. Engine choices are in the Dev mode section. */
export function VoiceSection() {
  const [vs, update] = useVoiceSettings()
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [mic, setMic] = useState<MicStatus | null>(null)
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [wakeNote, setWakeNote] = useState<string | null>(null)
  const [pttMode, setPttMode] = useState<'fn' | 'shortcut' | null>(null)

  const refresh = useCallback(() => {
    vd().pttMode?.().then(setPttMode).catch(() => {})
    voiceInfo().then(setInfo).catch(() => setInfo({ dictation: { available: false }, openaiVoices: [], transcriber: { chosen: 'openai', openaiReady: false }, local: NO_LOCAL, realtime: { available: false } }))
    vd().micStatus().then(setMic).catch(() => {})
  }, [])
  useEffect(() => {
    refresh()
    vd().listVoices().then(setVoices).catch(() => {})
    const off = vd().onWakeState?.((s) => setWakeNote(s.armed ? null : s.reason ?? null))
    window.addEventListener('focus', refresh)
    return () => { window.removeEventListener('focus', refresh); off?.(); stopSpeaking() }
  }, [refresh])

  const save = async (p: Partial<VoiceSettings>) => {
    setErr(null)
    const r = await update(p).catch((e) => ({ ok: false, error: errText(e) }))
    if (!r.ok) setErr(errText(r.error ?? 'Could not save'))
  }
  if (!vs) return null

  const hasKey = !!info?.openaiVoices.length
  const natural = vs.engine === 'openai' && hasKey
  const value = natural ? OPENAI + vs.openaiVoice : vs.sayVoice ?? ''
  const pick = (v: string) => (v.startsWith(OPENAI) ? save({ engine: 'openai', tts: 'openai', openaiVoice: v.slice(OPENAI.length) }) : save({ engine: 'local', tts: 'local', sayVoice: v }))

  return (
    <>
      <LocalFallbackHint feature="voice" />
      <LocalFallbackHint feature="dictation" />
      {info && !info.local.ready && !info.transcriber.openaiReady && <TranscriberFields info={info} setInfo={setInfo} refresh={refresh} hideSelect />}
      <SettingRow setting="voice.dictation-key" label="Dictate in a chat"><span className="hint">{dictateLabel(window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform))}</span></SettingRow>
      <SettingRow setting="voice.sidebar-key" label="Hide the sidebar"><span className="hint">{sidebarKeyLabel(window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform))}</span></SettingRow>
      <SettingRow setting="voice.thread-keys" label="New tab and close tab"><span className="hint">{threadKeysLabel(window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform))}</span></SettingRow>
      {err && <div className="error-text" role="alert">{err}</div>}
      <SettingRow setting="voice.voice" label="Voice">
        {(id) => (
          <>
            <select id={id} aria-label="Voice" value={value} onChange={(e) => void pick(e.target.value)}>
              <optgroup label="Mac voices">
                <option value="">System default</option>
                {voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang.replace('_', '-')})</option>)}
              </optgroup>
              {hasKey && <optgroup label="Natural (OpenAI)">{info!.openaiVoices.map((v) => <option key={v} value={OPENAI + v}>{v}</option>)}</optgroup>}
            </select>
            <button className="btn sm" onClick={() => void speak('Hello, this is how I sound.', vs)}>Play sample</button>
          </>
        )}
      </SettingRow>
      <LocalFallbackHint feature="speech" />
      <SettingRow setting="voice.speed" label="Speaking speed">
        {(id) => (
          <>
            <input id={id} type="range" aria-label="Speaking speed" min={MIN_WPM} max={MAX_WPM} step={5} value={vs.speechWpm} onChange={(e) => void save({ speechWpm: Number(e.target.value) })} />
            <span className="hint tnum">{vs.speechWpm}</span>
          </>
        )}
      </SettingRow>
      <SettingRow setting="voice.wake" label="Wake word" desc="Say “Hey Boathouse” to start talking.">
        <Switch checked={vs.wake} label="Wake word" onChange={(v) => void save({ wake: v })} />
      </SettingRow>
      {wakeNote && <span className="hint" role="status">{wakeNote}</span>}
      <SettingRow setting="voice.mic" label="Microphone" desc={mic && mic !== 'granted' ? 'Voice needs permission to use the microphone.' : undefined}>
        <>
          {mic && <span className={`badge ${mic === 'granted' ? 'ok' : ''}`}>{MIC_LABEL[mic]}</span>}
          {mic === 'not-determined' && <button className="btn sm" onClick={() => void vd().askMic().then(refresh)}>Allow</button>}
          {mic === 'denied' && <button className="btn sm" onClick={() => void vd().openMicSettings()}>Open Settings</button>}
        </>
      </SettingRow>
    </>
  )
}

/** The power rows of Settings > Voice. A separate surface (place 'voice-more') so Placed renders them after every plugin's rows, under the one More toggle. */
export function VoiceMore() {
  const [vs, update] = useVoiceSettings()
  const [err, setErr] = useState<string | null>(null)
  const save = async (p: Partial<VoiceSettings>) => {
    setErr(null)
    const r = await update(p).catch((e) => ({ ok: false, error: errText(e) }))
    if (!r.ok) setErr(errText(r.error ?? 'Could not save'))
  }
  if (!vs) return null
  return (
    <>
      {err && <div className="error-text" role="alert">{err}</div>}
      <SettingRow setting="voice.model" label="Spoken replies" desc={devModeHint(vs.voiceModel)}>
        {(id) => <ModelPicker id={id} label="Spoken replies" value={vs.voiceModel} options={MODEL_MODES} onChange={(v) => void save({ voiceModel: v as VoiceModelMode })} />}
      </SettingRow>
      <SettingRow setting="voice.on-device" label="Keep my speech on this Mac" desc="Turns speech into text on this Mac instead of online.">
        <Switch checked={vs.transcriber === 'apple'} label="Keep my speech on this Mac" onChange={(v) => void save({ transcriber: v ? 'apple' : 'live' })} />
      </SettingRow>
    </>
  )
}

/** Dictation engine, model download, and the other technical voice controls. Dev mode only. */
export function VoiceAdvanced() {
  const { devMode, navigate } = useApp()
  const [vs, update] = useVoiceSettings()
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pttMode, setPttMode] = useState<'fn' | 'shortcut' | null>(null)
  const refresh = useCallback(() => { voiceInfo().then(setInfo).catch(() => {}) }, [])
  useEffect(() => {
    refresh()
    vd().pttMode?.().then(setPttMode).catch(() => {})
  }, [refresh])
  const save = async (p: Partial<VoiceSettings>) => {
    setErr(null)
    const r = await update(p).catch((e) => ({ ok: false, error: errText(e) }))
    if (!r.ok) setErr(errText(r.error ?? 'Could not save'))
  }
  if (!rowShown('voice.stt-engine', devMode) || !vs) return null
  return (
    <>
      <SettingRow setting="voice.stt-engine" label="Dictation" desc="Auto uses a saved OpenAI key, and otherwise stays on this Mac.">
        {(id) => (
          <select id={id} aria-label="Dictation" value={vs.stt} onChange={(e) => void save({ stt: e.target.value as VoiceEngineChoice })}>
            <option value="auto">Auto</option>
            <option value="local">On this Mac</option>
            <option value="openai">OpenAI</option>
          </select>
        )}
      </SettingRow>
      <TranscriberFields setting="voice.transcriber" info={info} setInfo={setInfo} refresh={refresh} hideSelect />
      {info && !info.dictation.available && (
        <SettingRow setting="voice.setup-key" label="Dictation setup" desc="Needs an OpenAI key, or a local model. Keys live under Models.">
          <button className="btn sm" onClick={() => navigate('settings:providers')}>Open Providers</button>
        </SettingRow>
      )}
      <SettingRow setting="voice.shortcut" label="Open voice shortcut" desc="Used when fn cannot be captured.">
        {(id) => <ShortcutField id={id} ariaLabel="Open voice shortcut" value={vs.shortcut} defaultValue={DEFAULT_VOICE_SETTINGS.shortcut} onChange={(s) => save({ shortcut: s })} />}
      </SettingRow>
      <SettingRow setting="voice.ptt" label="Push-to-talk" desc="Used when fn cannot be captured.">
        {(id) => (
          <>
            <ShortcutField id={id} ariaLabel="Push-to-talk shortcut" value={vs.pttShortcut} defaultValue={DEFAULT_VOICE_SETTINGS.pttShortcut} onChange={(s) => save({ pttShortcut: s })} />
            {pttMode !== 'fn' && <button type="button" className="btn sm" onClick={() => void vd().openInputSettings?.()}>Input Monitoring</button>}
          </>
        )}
      </SettingRow>
      {pttMode === 'shortcut' && <span className="hint" role="status">The fn key needs Input Monitoring for Boathouse. If Boathouse is already on, remove it with − and add it again; updates reset this.</span>}
      <SettingRow setting="voice.tts-engine" label="Spoken reply engine" desc="OpenAI sends the reply off this Mac to make the voice.">
        {(id) => (
          <select id={id} aria-label="Spoken reply engine" value={vs.tts} onChange={(e) => void save({ tts: e.target.value as VoiceEngineChoice })}>
            <option value="auto">Auto</option>
            <option value="openai">OpenAI</option>
            <option value="local">macOS voice</option>
          </select>
        )}
      </SettingRow>
      <SettingRow setting="voice.pause" label="Pause before done" desc="How long silence waits before a spoken turn ends.">
        {(id) => (
          <select id={id} aria-label="Pause before done" value={PAUSES.includes(vs.vadSilenceMs) ? vs.vadSilenceMs : DEFAULT_VOICE_SETTINGS.vadSilenceMs} onChange={(e) => void save({ vadSilenceMs: Number(e.target.value) })}>
            {PAUSES.map((p) => <option key={p} value={p}>{p / 1000}s</option>)}
          </select>
        )}
      </SettingRow>
      {err && <div className="error-text" role="alert">{err}</div>}
    </>
  )
}
