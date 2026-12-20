import { VOICE_DEVICES, VOICE_IDLE_UNLOADS, VOICE_LANGUAGES, type AppleSpeechPrefs, type ExistingModel, type LocalWhisperStatus, type TranscriptionInfo, type VoiceDevice, type VoiceIdleUnload } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, existingWhisperModels, linkWhisperModel, removeWhisperModel, setWhisperModel, transcriptionInfo, transcriptionLocal, unloadWhisper } from '../../api'
import { Placed } from '../../components/PluginSurfaces'
import { TranscriberFields } from '../../components/TranscriberFields'
import { useApp } from '../../context'
import { dictateLabel } from '../../lib/dictation'
import { showToast } from '../../lib/toast'
import { Sec, type Save } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Button, Select, Switch } from '../../ui'

const IDLE_LABELS: Record<VoiceIdleUnload, string> = { never: 'Never', now: 'Immediately', '2m': 'After 2 minutes', '5m': 'After 5 minutes', '10m': 'After 10 minutes', '15m': 'After 15 minutes', '1h': 'After 1 hour' }
const DEVICE_LABELS: Record<VoiceDevice, string> = { auto: 'Auto (GPU, then CPU)', gpu: 'GPU', cpu: 'CPU' }
type Filter = 'all' | 'en' | 'multi'

/** Settings > Voice: dictation language and streaming, the local speech models (download, use, link a file already on disk, remove), and how recognition runs (GPU or CPU, idle unload). */
export function VoicePage({ save }: { save: Save }) {
  const { settings } = useApp()
  const [info, setInfo] = useState<TranscriptionInfo | null>(null)
  const [existing, setExisting] = useState<ExistingModel[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>(settings.voiceLanguage === 'auto' || settings.voiceLanguage === 'en' ? 'all' : 'multi')
  const [linkId, setLinkId] = useState('base')
  const [linkPath, setLinkPath] = useState('')
  // Apple's on-device recogniser (macOS 26+): only offered when the helper lists locales.
  const apple = window.desktop?.appleSpeech
  const [aPrefs, setAPrefs] = useState<AppleSpeechPrefs | null>(null)
  const [aLocales, setALocales] = useState<string[]>([])
  const [aBusy, setABusy] = useState(false)
  useEffect(() => { if (!apple) return; void apple.getSettings().then(setAPrefs).catch(() => {}); void apple.available().then(setALocales).catch(() => {}) }, [apple])
  const appleOn = !!aPrefs?.on && aLocales.length > 0
  const pickEngine = (v: string) => {
    const on = v === 'apple'
    void apple?.setSettings({ on }).then(setAPrefs)
    if (!on) void api.setCapability('transcriber', v).then(refresh).catch((e) => setErr(errText(e)))
  }
  const refresh = useCallback(() => { transcriptionInfo().then(setInfo).catch((e) => setErr(errText(e))); existingWhisperModels().then(setExisting).catch(() => setExisting([])) }, [])
  useEffect(() => { refresh(); window.addEventListener('focus', refresh); return () => window.removeEventListener('focus', refresh) }, [refresh])
  const local = info?.local
  const setLocal = (l: LocalWhisperStatus) => setInfo((i) => (i ? { ...i, local: l } : i))
  // A download shows progress: poll the local status once a second until it ends.
  useEffect(() => {
    if (!local?.download) return
    const t = setInterval(() => { transcriptionLocal().then((l) => { setLocal(l); if (!l.download) refresh() }).catch(() => {}) }, 1000)
    return () => clearInterval(t)
  }, [local?.download, refresh])
  const act = async (fn: () => Promise<LocalWhisperStatus | unknown>) => { setErr(null); try { const r = await fn(); if (r && typeof r === 'object' && 'models' in r) setLocal(r as LocalWhisperStatus) } catch (e) { setErr(errText(e)) } refresh() }
  const mac = window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
  const models = (local?.models ?? []).filter((m) => filter === 'all' || m.lang === filter)

  return (
    <>
      <Sec title="Dictation">
        <SettingRow setting="voice.transcribe-with" label="Transcribe with" desc={`Where your voice becomes text. Use the microphone in a message box or press ${dictateLabel(mac)}. Nothing is sent until you send it yourself.`}>
          <Select label="Transcribe with" value={appleOn ? 'apple' : (info?.transcriber.chosen ?? 'openai')} onChange={pickEngine}
            options={[...(aLocales.length ? [{ value: 'apple', label: 'This Mac (Apple speech)' }] : []), { value: 'local', label: `This computer (whisper.cpp)${local?.ready ? '' : ' - not set up'}`, disabled: !local?.ready && info?.transcriber.chosen !== 'local' }, { value: 'openai', label: `OpenAI${info?.transcriber.openaiReady ? '' : ' - needs an OpenAI key'}`, disabled: !info?.transcriber.openaiReady && info?.transcriber.chosen !== 'openai' }]} />
        </SettingRow>
        {appleOn && aPrefs && (
          <SettingRow setting="voice.apple-locale" label="Apple speech language" desc="Follows the Language row below unless you pick one. The first use of a language downloads Apple's model.">
            <Select label="Apple speech language" value={aPrefs.locale} onChange={(v) => void apple?.setSettings({ locale: v }).then(setAPrefs)} options={[{ value: '', label: 'Follow Language' }, ...aLocales.map((l) => ({ value: l, label: l }))]} />
            <Button size="sm" disabled={aBusy} onClick={() => { setABusy(true); void apple!.prepare(aPrefs.locale || navigator.language).then((r) => showToast(r.ok ? `Apple speech is ready for ${r.value}.` : 'That language is not available. Pick another.', { id: 'apple-prepare' })).finally(() => setABusy(false)) }}>{aBusy ? 'Preparing' : 'Prepare'}</Button>
          </SettingRow>
        )}
        <TranscriberFields info={info} setInfo={setInfo} refresh={refresh} hideSelect hideModel />
        <SettingRow setting="voice.language" label="Language" desc="English-only models always use English. Pick a multilingual model for anything else.">
          <Select label="Language" value={settings.voiceLanguage} onChange={(v) => void save({ voiceLanguage: v })} options={VOICE_LANGUAGES.map(([value, label]) => ({ value, label }))} />
        </SettingRow>
        <SettingRow setting="voice.streaming" label="Streaming transcription" desc="Shows the words while you speak, so they are ready sooner. Local models only. Turn it off if your Mac falls behind.">
          <Switch checked={settings.voiceStreaming} label="Streaming transcription" onChange={(v) => void save({ voiceStreaming: v })} />
        </SettingRow>
      </Sec>
      <Sec title="Speech models">
        <SettingRow setting="voice.models" label="Speech models" desc="Models that run on this Mac. Download one, or link a file you already have.">
          <Select label="Show models for" value={filter} onChange={(v) => setFilter(v as Filter)} options={[{ value: 'all', label: 'All languages' }, { value: 'en', label: 'English only' }, { value: 'multi', label: 'Multilingual' }]} />
        </SettingRow>
        {local && !local.binary && <span className="hint">Install whisper.cpp above to use these.</span>}
        {models.map((m) => {
          const on = local!.model === m.id, dl = local!.download?.model === m.id ? local!.download : null
          return (
            <SettingRow key={m.id} label={m.label} desc={dl ? `Downloading ${Math.round(dl.received / 1e6)}${dl.total ? ` of ${Math.round(dl.total / 1e6)}` : ''} MB` : `${m.mb} MB · ${m.ready ? (m.linked ? 'Your own file' : 'Downloaded') : 'Not downloaded'}${on ? ' · In use' : ''}`}>
              {on && m.ready ? <span className="hint">In use</span> : <Button size="sm" disabled={!!local!.download} onClick={() => void act(() => setWhisperModel(m.id))}>{m.ready ? 'Use model' : 'Download'}</Button>}
              {m.ready && !on && <Button size="sm" variant="ghost" onClick={() => void act(() => removeWhisperModel(m.id))}>{m.linked ? 'Unlink' : 'Delete'}</Button>}
            </SettingRow>
          )
        })}
        {existing.map((f) => (
          <SettingRow key={f.path} label={`${f.id} on this Mac`} desc={`${f.source} · ${f.mb} MB · ${f.path}`}>
            <Button size="sm" onClick={() => void act(() => linkWhisperModel(f.id, f.path))}>Use existing</Button>
          </SettingRow>
        ))}
        <SettingRow label="Use a file on disk" desc="The full path of a whisper.cpp model (a ggml .bin file). It stays where it is.">
          <Select label="Model for the file" value={linkId} onChange={setLinkId} options={(local?.models ?? []).map((m) => ({ value: m.id, label: m.label }))} />
          <input className="input" aria-label="Path to a model file" placeholder="/path/to/ggml-base.bin" value={linkPath} onChange={(e) => setLinkPath(e.target.value)} />
          <Button size="sm" disabled={!linkPath.trim()} onClick={() => void act(() => linkWhisperModel(linkId, linkPath.trim()).then((r) => { setLinkPath(''); return r }))}>Link</Button>
        </SettingRow>
        {err && <div className="error-text" role="alert">{err}</div>}
      </Sec>
      {window.desktop?.restartAudioService && (
        <Sec title="Microphone">
          <SettingRow setting="voice.restart-audio" label="Restart the audio service" desc="If the microphone records silence after a sleep or a device change, restart the part of Tabs that talks to the audio hardware.">
            <Button size="sm" onClick={() => void window.desktop.restartAudioService!().then((ok) => showToast(ok ? 'Audio service restarted. Try the microphone again.' : 'Nothing to restart.', { id: 'audio-restart' }))}>Restart</Button>
          </SettingRow>
        </Sec>
      )}
      <Placed title="Voice" place="voice" split />
      <Sec title="Recognition">
        <SettingRow setting="voice.device" label="Run speech recognition on" desc="Auto uses the GPU and switches to the CPU for good once the GPU fails.">
          <Select label="Run speech recognition on" value={settings.voiceDevice} onChange={(v) => void save({ voiceDevice: v as VoiceDevice })} options={VOICE_DEVICES.map((v) => ({ value: v, label: DEVICE_LABELS[v] }))} />
        </SettingRow>
        <SettingRow setting="voice.idle-unload" label="Unload the speech model when idle" desc={local?.loaded ? 'The model is in memory now.' : 'The model is not in memory now. It loads on the next recording.'}>
          <Select label="Unload the speech model when idle" value={settings.voiceIdleUnload} onChange={(v) => void save({ voiceIdleUnload: v as VoiceIdleUnload })} options={VOICE_IDLE_UNLOADS.map((v) => ({ value: v, label: IDLE_LABELS[v] }))} />
          <Button size="sm" disabled={!local?.loaded} onClick={() => void act(unloadWhisper)}>Unload now</Button>
        </SettingRow>
      </Sec>
    </>
  )
}
