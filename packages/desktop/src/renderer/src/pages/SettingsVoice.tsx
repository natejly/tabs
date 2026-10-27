import { DEFAULT_QUICK_CHECKS, DEFAULT_VOICE_SETTINGS, MAX_WPM, MIN_WPM, QUICK_CHECK_MODELS, type LocalWhisperStatus, type MicStatus, type VoiceEngineChoice, type VoiceInfo, type VoiceModelMode, type VoiceSettings } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, voiceInfo } from '../api'
import { acceleratorFrom, prettyAccelerator } from '../lib/accelerator'
import { speak, stopSpeaking } from '../lib/speaker'
import { useVoiceSettings, vd } from '../lib/voiceApi'
import { ModelPicker } from '../components/ModelPicker'
import { groupQuick, useProviders } from '../components/ModelSelect'
import { TranscriberFields } from '../components/TranscriberFields'
import { LocalFallbackHint } from '../components/LocalFallbacks'
import { Switch } from '../ui'
import { useApp } from '../context'
import { SettingRow } from './settingRow'
import type { Save } from './common'

const MIC_LABEL: Record<MicStatus, string> = { granted: 'Allowed', denied: 'Not allowed', 'not-determined': 'Not asked', restricted: 'Blocked by your Mac' }
const PAUSES = [500, 700, 1000, 1500]
const OPENAI = 'openai:'
const NO_LOCAL: LocalWhisperStatus = { binary: null, brew: false, model: 'base.en', ready: false, models: [] }
const MODEL_MODES: { id: VoiceModelMode; label: string }[] = [{ id: 'auto', label: 'Auto' }, { id: 'same', label: 'Same as the Bot' }, { id: 'fast', label: 'Fast' }]
/** Shown only for the non-default choices; Auto needs no explanation. */
const devModeHint = (m: VoiceModelMode): string | undefined => (m === 'auto' ? undefined : MODEL_HINT[m])
const MODEL_HINT: Record<VoiceModelMode, string> = {
  auto: 'Short turns use a small fast model, and everything else uses the Bot\'s own model.',
  same: 'Every spoken turn uses the Bot\'s own model.',
  fast: 'Every spoken turn uses a small fast model of the same provider.',
}

/** Cheap yes/no helper. The model picker is Dev mode only. */
export function QuickChecks({ save, part }: { save: Save; part: 'switch' | 'model' }) {
  const { settings } = useApp()
  const { list } = useProviders()
  const q = settings.quickChecks ?? DEFAULT_QUICK_CHECKS
  const [localOk, setLocalOk] = useState(false)
  useEffect(() => {
    if (part !== 'model') return
    api.localRuntimes().then((r) => setLocalOk(r.runtimes.some((x) => x.id === r.active && x.logprobs && (x.running || (x.id === 'llama' && x.installed))))).catch(() => setLocalOk(false))
  }, [part])
  const planIds = new Set((list ?? []).flatMap((p) => p.models.filter((m) => m.pays === 'plan').map((m) => m.id)))
  if (part === 'switch') {
    return (
      <>
      <SettingRow label="Quick checks" desc="A cheaper model answers simple checks.">
        <Switch checked={q.enabled} label="Quick checks" onChange={(v) => void save({ quickChecks: { ...q, enabled: v } })} />
      </SettingRow>
      <LocalFallbackHint feature="quick-checks" />
      </>
    )
  }
  return (
    <SettingRow label="Quick check model">
      {(id) => <ModelPicker id={id} label="Quick check model" value={q.model} options={[]} groups={groupQuick(QUICK_CHECK_MODELS, planIds, localOk)} onChange={(model) => void save({ quickChecks: { ...q, model } })} />}
    </SettingRow>
  )
}

/** General > Voice. Engine choices live in the Advanced section. */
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
      <SettingRow label="Shortcut">
        {pttMode === 'shortcut' ? (
          <>
            <span className="hint">{vs.pttShortcut}</span>
            <button type="button" className="btn sm" onClick={() => void vd().openInputSettings?.()}>Input Monitoring</button>
          </>
        ) : <span className="hint">Hold fn</span>}
      </SettingRow>
      {pttMode === 'shortcut' && <span className="hint" role="status">The fn key needs Input Monitoring for Boathouse. If Boathouse is already on, remove it with − and add it again; updates reset this.</span>}
      {err && <div className="error-text" role="alert">{err}</div>}
      <SettingRow label="Voice">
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
      <SettingRow label="Live voice speed">
        {(id) => (
          <>
            <input id={id} type="range" aria-label="Live voice speed" min={MIN_WPM} max={MAX_WPM} step={5} value={vs.speechWpm} onChange={(e) => void save({ speechWpm: Number(e.target.value) })} />
            <span className="hint tnum">{vs.speechWpm}</span>
          </>
        )}
      </SettingRow>
      <SettingRow label="Spoken replies model" desc={devModeHint(vs.voiceModel)}>
        {(id) => <ModelPicker id={id} label="Spoken replies model" value={vs.voiceModel} options={MODEL_MODES} onChange={(v) => void save({ voiceModel: v as VoiceModelMode })} />}
      </SettingRow>
      <SettingRow label="Wake word" desc="Say “Hey Boathouse”.">
        <Switch checked={vs.wake} label="Wake word" onChange={(v) => void save({ wake: v })} />
      </SettingRow>
      {wakeNote && <span className="hint" role="status">{wakeNote}</span>}
      <SettingRow label="On-device transcription">
        <Switch checked={vs.transcriber === 'apple'} label="On-device transcription" onChange={(v) => void save({ transcriber: v ? 'apple' : 'live' })} />
      </SettingRow>
      <SettingRow label="Microphone" desc={mic && mic !== 'granted' ? 'Voice needs permission to use the microphone.' : undefined}>
        <>
          {mic && <span className={`badge ${mic === 'granted' ? 'ok' : ''}`}>{MIC_LABEL[mic]}</span>}
          {mic === 'not-determined' && <button className="btn sm" onClick={() => void vd().askMic().then(refresh)}>Allow</button>}
          {mic === 'denied' && <button className="btn sm" onClick={() => void vd().openMicSettings()}>Open Settings</button>}
        </>
      </SettingRow>
    </>
  )
}

/** Dictation engine, model download, and the other technical voice controls. Dev mode only. */
export function VoiceAdvanced() {
  const { devMode } = useApp()
  const [vs, update] = useVoiceSettings()
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pttMode, setPttMode] = useState<'fn' | 'shortcut' | null>(null)
  const [keying, setKeying] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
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
  const saveKey = async () => {
    setBusy(true); setErr(null)
    try { await api.setProviderKey('openai', key.trim()); setKey(''); setKeying(false); refresh() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  if (!devMode || !vs) return null
  return (
    <>
      <SettingRow label="Dictation" desc="Auto uses a saved OpenAI key, and otherwise stays on this Mac.">
        {(id) => (
          <select id={id} aria-label="Dictation" value={vs.stt} onChange={(e) => void save({ stt: e.target.value as VoiceEngineChoice })}>
            <option value="auto">Auto</option>
            <option value="local">On this Mac</option>
            <option value="openai">OpenAI</option>
          </select>
        )}
      </SettingRow>
      <TranscriberFields info={info} setInfo={setInfo} refresh={refresh} hideSelect />
      {info && !info.dictation.available && (
        <SettingRow label="Dictation setup" desc="Needs an OpenAI key, or a local model.">
          {!keying
            ? <button className="btn sm" onClick={() => setKeying(true)}>Add key</button>
            : (
              <>
                <input aria-label="OpenAI API key" type="password" autoComplete="off" placeholder="Paste OpenAI API key" value={key} onChange={(e) => setKey(e.target.value)} />
                <button className="btn sm primary" disabled={busy || key.trim().length < 8} aria-busy={busy} onClick={() => void saveKey()}>Save</button>
                <button className="btn sm ghost" onClick={() => { setKeying(false); setKey('') }}>Cancel</button>
              </>
            )}
        </SettingRow>
      )}
      <SettingRow label="Open voice shortcut" desc="Used when fn cannot be captured.">
        {(id) => <ShortcutField id={id} ariaLabel="Open voice shortcut" value={vs.shortcut} defaultValue={DEFAULT_VOICE_SETTINGS.shortcut} onChange={(s) => save({ shortcut: s })} />}
      </SettingRow>
      <SettingRow label="Push-to-talk" desc="Used when fn cannot be captured.">
        {(id) => (
          <>
            <ShortcutField id={id} ariaLabel="Push-to-talk shortcut" value={vs.pttShortcut} defaultValue={DEFAULT_VOICE_SETTINGS.pttShortcut} onChange={(s) => save({ pttShortcut: s })} />
            {pttMode !== 'fn' && <button type="button" className="btn sm" onClick={() => void vd().openInputSettings?.()}>Input Monitoring</button>}
          </>
        )}
      </SettingRow>
      <SettingRow label="Spoken reply engine" desc="OpenAI sends the reply off this Mac to make the voice.">
        {(id) => (
          <select id={id} aria-label="Spoken reply engine" value={vs.tts} onChange={(e) => void save({ tts: e.target.value as VoiceEngineChoice })}>
            <option value="auto">Auto</option>
            <option value="openai">OpenAI</option>
            <option value="local">macOS voice</option>
          </select>
        )}
      </SettingRow>
      <SettingRow label="Wake word engine" desc="Another phrase needs a replacement model in the wake helper." />
      <SettingRow label="Pause before done" desc="How long silence waits before a spoken turn ends.">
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

/** Click, press the keys; Esc puts back the default. The main process says if the shortcut is taken. */
export function ShortcutField({ id, value, onChange, defaultValue, ariaLabel = 'Quick entry shortcut' }: { id: string; value: string; onChange(s: string): void; defaultValue: string; ariaLabel?: string }) {
  const [rec, setRec] = useState(false)
  return (
    <button id={id} type="button" className="btn" aria-label={`${ariaLabel}, ${prettyAccelerator(value)}. Click to change.`}
      onClick={() => setRec(true)} onBlur={() => setRec(false)}
      onKeyDown={(e) => {
        if (!rec) return
        e.preventDefault()
        if (e.key === 'Escape') { setRec(false); return onChange(defaultValue) }
        const a = acceleratorFrom(e)
        if (a) { setRec(false); onChange(a) }
      }}>
      {rec ? 'Press the new shortcut (Esc resets)' : prettyAccelerator(value)}
    </button>
  )
}
