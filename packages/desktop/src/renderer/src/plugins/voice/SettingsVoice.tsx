import { NATURAL_WPM, TALK_SILENCE_MAX, TALK_SILENCE_MIN, TALK_WPM_MAX, TALK_WPM_MIN, VOICE_DEVICES, VOICE_IDLE_UNLOADS, VOICE_LANGUAGES, type AppleSpeechPrefs, type ExistingModel, type LocalWhisperStatus, type TalkListen, type TranscriptionInfo, type VoiceDevice, type VoiceIdleUnload } from '@boathouse/protocol'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { api, errText, existingWhisperModels, linkWhisperModel, removeWhisperModel, setWhisperModel, transcriptionInfo, transcriptionLocal, unloadWhisper } from '../../api'
import { Placed } from '../../components/PluginSurfaces'
import { modelError, TranscriberFields } from '../../components/TranscriberFields'
import { useApp } from '../../context'
import { showToast } from '../../lib/toast'
import { MoreBlocks, Sec, type Save } from '../../pages/common'
import { SettingRow } from '../../pages/settingRow'
import { Button, Select, Switch } from '../../ui'
import { t } from '../../../../shared/i18n'

const IDLE_LABELS: Record<VoiceIdleUnload, string> = { never: 'Never', now: 'Immediately', '2m': 'After 2 minutes', '5m': 'After 5 minutes', '10m': 'After 10 minutes', '15m': 'After 15 minutes', '1h': 'After 1 hour' }
const DEVICE_LABELS: Record<VoiceDevice, string> = { auto: 'Auto (GPU, then CPU)', gpu: 'GPU', cpu: 'CPU' }
type Filter = 'all' | 'en' | 'multi'
const WPMS = [120, 140, NATURAL_WPM, 180, 200, TALK_WPM_MAX].filter((w) => w >= TALK_WPM_MIN)
const PAUSES = [400, 500, 700, 1000, 1500, TALK_SILENCE_MAX].filter((w) => w >= TALK_SILENCE_MIN)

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
  // A failed model download is told under More, so More opens for it, and stays open when Download is pressed again (that clears the error).
  const failed = modelError(local)
  const [look, setLook] = useState(false)
  useEffect(() => { if (failed) setLook(true) }, [failed])
  const told = failed && <div className="error-text" role="alert">{errText(failed)}</div> // under the model it is about, or last when the filter hides that one
  const act = async (fn: () => Promise<LocalWhisperStatus | unknown>) => { setErr(null); try { const r = await fn(); if (r && typeof r === 'object' && 'models' in r) setLocal(r as LocalWhisperStatus) } catch (e) { setErr(errText(e)) } refresh() }
  const mac = window.desktop?.environment?.platform === 'darwin' || /Mac/.test(navigator.platform)
  const talk = window.desktop?.talk
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>([])
  useEffect(() => { void talk?.listVoices().then(setVoices).catch(() => {}) }, [talk])
  const models = (local?.models ?? []).filter((m) => filter === 'all' || m.lang === filter)

  return (
    <>
      <Sec title={t('Dictation')}>
        <SettingRow setting="voice.transcribe-with" label={t('Transcribe with')} desc={t('Press the microphone or {keys} in a message box. Esc discards.', { keys: mac ? '⌘D' : 'Ctrl+D' })}>
          <Select label={t('Transcribe with')} value={appleOn ? 'apple' : (info?.transcriber.chosen ?? 'openai')} onChange={pickEngine}
            options={[...(aLocales.length ? [{ value: 'apple', label: t('Apple speech, on this Mac') }] : []), { value: 'local', label: local?.ready ? t('On this computer') : t('On this computer (not set up)'), disabled: !local?.ready && info?.transcriber.chosen !== 'local' }, { value: 'openai', label: info?.transcriber.openaiReady ? 'OpenAI' : t('OpenAI (needs a key)'), disabled: !info?.transcriber.openaiReady && info?.transcriber.chosen !== 'openai' }]} />
        </SettingRow>
        {appleOn && aPrefs && (
          <SettingRow setting="voice.apple-locale" label={t('Apple speech language')} desc={t('Follows Spoken language below unless you pick one. The first use of a language downloads Apple\'s model.')}>
            <Select label={t('Apple speech language')} value={aPrefs.locale} onChange={(v) => void apple?.setSettings({ locale: v }).then(setAPrefs)} options={[{ value: '', label: t('Follow spoken language') }, ...aLocales.map((l) => ({ value: l, label: l }))]} />
            <Button size="sm" disabled={aBusy} onClick={() => { setABusy(true); void apple!.prepare(aPrefs.locale || navigator.language).then((r) => showToast(r.ok ? `Apple speech is ready for ${r.value}.` : 'That language is not available. Pick another.', { id: 'apple-prepare' })).finally(() => setABusy(false)) }}>{aBusy ? t('Preparing') : t('Prepare')}</Button>
          </SettingRow>
        )}
        <TranscriberFields info={info} setInfo={setInfo} refresh={refresh} />
        <SettingRow setting="voice.language" label={t('Spoken language')} desc={t('English-only models always use English.')}>
          <Select label={t('Spoken language')} value={settings.voiceLanguage} onChange={(v) => void save({ voiceLanguage: v })} options={VOICE_LANGUAGES.map(([value, label]) => ({ value, label }))} />
        </SettingRow>
      </Sec>
      {talk && (
        <Sec title={t('Talk mode')}>
          {/* Push to talk needs a Mac helper: elsewhere the row shows only to move a saved Push to talk back to Hands-free. */}
          {(mac || settings.talkListen === 'ptt') && (
            <SettingRow setting="voice.talk-listen" label={t('Talk mode listening')} desc={mac ? t('Push to talk listens while you hold fn.') : t('Push to talk works on a Mac only. Pick Hands-free to talk here.')}>
              <Select label={t('Talk mode listening')} value={settings.talkListen} onChange={(v) => void save({ talkListen: v as TalkListen })} options={[{ value: 'always', label: t('Hands-free') }, { value: 'ptt', label: mac ? t('Push to talk') : t('Push to talk (Mac only)'), disabled: !mac }]} />
              {mac && settings.talkListen === 'ptt' && <Button size="sm" onClick={() => void talk.openInputSettings()}>{t('Allow fn key')}</Button>}
            </SettingRow>
          )}
          {voices.length > 0 && <SettingRow setting="voice.talk-voice" label={t('Spoken reply voice')} desc={t('Reads replies aloud.')}>
            <Select label={t('Spoken reply voice')} value={settings.talkVoice} onChange={(v) => void save({ talkVoice: v })} options={[{ value: '', label: t('Automatic') }, ...(settings.talkVoice && !voices.some((v) => v.name === settings.talkVoice) ? [{ value: settings.talkVoice, label: `${settings.talkVoice} (not installed)` }] : []), ...voices.map((v) => ({ value: v.name, label: `${v.name} (${v.lang})` }))]} />
          </SettingRow>}
          <SettingRow setting="voice.talk-wpm" label={t('Speaking speed')} desc={t('Words per minute.')}>
            <Select label={t('Speaking speed')} value={String(settings.talkWpm)} onChange={(v) => void save({ talkWpm: Number(v) })} options={[...(WPMS.includes(settings.talkWpm) ? [] : [settings.talkWpm]), ...WPMS].sort((a, b) => a - b).map((w) => ({ value: String(w), label: `${w} words per minute${w === NATURAL_WPM ? ' (default)' : ''}` }))} />
          </SettingRow>
          <SettingRow setting="voice.talk-silence" label={t('Pause that ends your turn')} desc={t('How long you stay quiet before it replies.')}>
            <Select label={t('Pause that ends your turn')} value={String(settings.talkSilenceMs)} onChange={(v) => void save({ talkSilenceMs: Number(v) })} options={[...(PAUSES.includes(settings.talkSilenceMs) ? [] : [settings.talkSilenceMs]), ...PAUSES].sort((a, b) => a - b).map((w) => ({ value: String(w), label: `${w / 1000} seconds` }))} />
          </SettingRow>
          {mac && <SettingRow setting="voice.talk-wake" label={t('Wake phrase "Hey Tabby"')} desc={t('Listens on this Mac only. No audio is sent.')}>
            <Switch checked={settings.talkWake} label={t('Wake phrase Hey Tabby')} onChange={(v) => void save({ talkWake: v })} />
          </SettingRow>}
        </Sec>
      )}
      <Placed title={t('Voice')} place="voice" split />
      <MoreBlocks defaultOpen={look}>
      <Sec title={t('Live text')}>
        <SettingRow setting="voice.streaming" label={t('Streaming transcription')} desc={t('Words appear as you speak. Local models only.')}>
          <Switch checked={settings.voiceStreaming} label={t('Streaming transcription')} onChange={(v) => void save({ voiceStreaming: v })} />
        </SettingRow>
        <SettingRow setting="voice.live" label={t('Live call transcription')} desc={t('Sends call audio to OpenAI while you talk.')}>
          <Switch checked={settings.voiceLive} label={t('Live call transcription')} onChange={(v) => void save({ voiceLive: v })} />
        </SettingRow>
      </Sec>
      <Sec title={t('Speech models')}>
        <SettingRow setting="voice.models" label={t('Show')} desc={t('Download one, or link a file you have.')}>
          <Select label={t('Show models for')} value={filter} onChange={(v) => setFilter(v as Filter)} options={[{ value: 'all', label: t('All languages') }, { value: 'en', label: t('English only') }, { value: 'multi', label: t('Multilingual') }]} />
        </SettingRow>
        {local && !local.binary && <span className="hint">{t('Install whisper.cpp above to use these.')}</span>}
        {models.map((m) => {
          const on = local!.model === m.id, dl = local!.download?.model === m.id ? local!.download : null
          return (
            <Fragment key={m.id}>
            <SettingRow label={m.label} desc={dl ? `Downloading ${Math.round(dl.received / 1e6)}${dl.total ? ` of ${Math.round(dl.total / 1e6)}` : ''} MB` : `${m.mb} MB · ${m.ready ? (m.linked ? 'Your own file' : 'Downloaded') : 'Not downloaded'}${on ? ' · In use' : ''}`}>
              {on && m.ready ? <span className="hint">{t('In use')}</span> : <Button size="sm" disabled={!!local!.download} onClick={() => void act(() => setWhisperModel(m.id))}>{m.ready ? t('Use model') : t('Download')}</Button>}
              {m.ready && !on && <Button size="sm" variant="ghost" onClick={() => void act(() => removeWhisperModel(m.id))}>{m.linked ? t('Unlink') : t('Delete')}</Button>}
            </SettingRow>
            {on && told}
            </Fragment>
          )
        })}
        {existing.map((f) => (
          <SettingRow key={f.path} label={t('{id} on this computer', { id: f.id })} desc={`${f.source} · ${f.mb} MB · ${f.path}`}>
            <Button size="sm" onClick={() => void act(() => linkWhisperModel(f.id, f.path))}>{t('Use existing')}</Button>
          </SettingRow>
        ))}
        <SettingRow label={t('Use a file on disk')} desc={t('Path to a whisper.cpp .bin file.')}>
          <Select label={t('Model for the file')} value={linkId} onChange={setLinkId} options={(local?.models ?? []).map((m) => ({ value: m.id, label: m.label }))} />
          <input className="input" aria-label={t('Path to a model file')} placeholder={t('/path/to/ggml-base.bin')} style={{ minWidth: 200 }} value={linkPath} onChange={(e) => setLinkPath(e.target.value)} />
          <Button size="sm" disabled={!linkPath.trim()} onClick={() => void act(() => linkWhisperModel(linkId, linkPath.trim()).then((r) => { setLinkPath(''); return r }))}>{t('Link')}</Button>
        </SettingRow>
        {!models.some((m) => m.id === local?.model) && told}
        {err && <div className="error-text" role="alert">{err}</div>}
      </Sec>
      {window.desktop?.restartAudioService && (
        <Sec title={t('Microphone')}>
          <SettingRow setting="voice.restart-audio" label={t('Restart the audio service')} desc={t('If the microphone records silence.')}>
            <Button size="sm" onClick={() => void window.desktop.restartAudioService!().then((ok) => showToast(ok ? 'Audio service restarted. Try the microphone again.' : 'Nothing to restart.', { id: 'audio-restart' }))}>{t('Restart')}</Button>
          </SettingRow>
        </Sec>
      )}
      <Sec title={t('Recognition')}>
        <SettingRow setting="voice.device" label={t('Run speech recognition on')} desc={t('Auto uses the GPU, else the CPU.')}>
          <Select label={t('Run speech recognition on')} value={settings.voiceDevice} onChange={(v) => void save({ voiceDevice: v as VoiceDevice })} options={VOICE_DEVICES.map((v) => ({ value: v, label: DEVICE_LABELS[v] }))} />
        </SettingRow>
        <SettingRow setting="voice.idle-unload" label={t('Unload the speech model when idle')} desc={local?.loaded ? t('The model is in memory now.') : t('The model is not in memory now. It loads on the next recording.')}>
          <Select label={t('Unload the speech model when idle')} value={settings.voiceIdleUnload} onChange={(v) => void save({ voiceIdleUnload: v as VoiceIdleUnload })} options={VOICE_IDLE_UNLOADS.map((v) => ({ value: v, label: IDLE_LABELS[v] }))} />
          <Button size="sm" disabled={!local?.loaded} onClick={() => void act(unloadWhisper)}>{t('Unload now')}</Button>
        </SettingRow>
      </Sec>
      </MoreBlocks>
    </>
  )
}
