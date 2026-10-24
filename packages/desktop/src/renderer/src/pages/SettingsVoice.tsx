import { DEFAULT_QUICK_CHECKS, DEFAULT_VOICE_SETTINGS, QUICK_CHECK_MODELS, type LocalWhisperStatus, type MicStatus, type VoiceEngineChoice, type VoiceInfo, type VoiceModelMode, type VoiceSettings } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api, errText, voiceInfo } from '../api'
import { acceleratorFrom, prettyAccelerator } from '../lib/accelerator'
import { speak, stopSpeaking } from '../lib/speaker'
import { resolveHandsFree } from '../lib/talk/engine'
import { useVoiceSettings, vd } from '../lib/voiceApi'
import { ModelPicker } from '../components/ModelPicker'
import { groupQuick, useProviders } from '../components/ModelSelect'
import { TranscriberFields } from '../components/TranscriberFields'
import { Field, Switch } from '../ui'
import { useApp } from '../context'
import type { Save } from './common'

const MIC_LABEL: Record<MicStatus, string> = { granted: 'Allowed', denied: 'Not allowed', 'not-determined': 'Not asked', restricted: 'Blocked by your Mac' }
const PAUSES = [500, 700, 1000, 1500]
const OPENAI = 'openai:'
const NO_LOCAL: LocalWhisperStatus = { binary: null, brew: false, model: 'base.en', ready: false, models: [] }
const MODEL_MODES: { id: VoiceModelMode; label: string }[] = [{ id: 'auto', label: 'Auto' }, { id: 'same', label: 'Same as the Bot' }, { id: 'fast', label: 'Fast' }]
const MODEL_HINT: Record<VoiceModelMode, string> = {
  auto: 'Short, casual turns that need no tools get a quick answer from a small fast model; everything else uses the Bot\'s own model.',
  same: 'Every spoken turn uses the Bot\'s own model.',
  fast: 'Every spoken turn uses a small fast model of the same provider. Fastest, but it may think less on hard questions.',
}

/** Cheap yes/no helper. Shown in normal settings; risky actions still ask the owner. */
export function QuickChecks({ save }: { save: Save }) {
  const { settings } = useApp()
  const { list } = useProviders()
  const q = settings.quickChecks ?? DEFAULT_QUICK_CHECKS
  const [localOk, setLocalOk] = useState(false)
  useEffect(() => {
    api.localRuntimes().then((r) => setLocalOk(r.runtimes.some((x) => x.id === r.active && x.logprobs && (x.running || (x.id === 'llama' && x.installed))))).catch(() => setLocalOk(false))
  }, [])
  const planIds = new Set((list ?? []).flatMap((p) => p.models.filter((m) => m.pays === 'plan').map((m) => m.id)))
  return (
    <div className="field">
      <div className="row gap-3">
        <div className="grow stack">
          <span className="item-title">Quick checks</span>
          <span className="hint">Uses a fast, low-cost helper for simple yes-or-no decisions. Anything risky still asks you.</span>
        </div>
        <Switch checked={q.enabled} label="Quick checks" onChange={(v) => void save({ quickChecks: { ...q, enabled: v } })} />
      </div>
      <Field label="Quick check model">
        {(id) => <ModelPicker id={id} label="Quick check model" value={q.model} options={[]} groups={groupQuick(QUICK_CHECK_MODELS, planIds, localOk)} onChange={(model) => void save({ quickChecks: { ...q, model } })} />}
      </Field>
    </div>
  )
}

/** General > Voice: talk-mode status, quick-entry shortcut, voice, microphone. Engine choices live in Settings > Models. */
export function VoiceSection() {
  const [vs, update] = useVoiceSettings()
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [mic, setMic] = useState<MicStatus | null>(null)
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [keying, setKeying] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [pttMode, setPttMode] = useState<'fn' | 'shortcut' | null>(null)
  const [wakeNote, setWakeNote] = useState<string | null>(null)

  const refresh = useCallback(() => {
    voiceInfo().then(setInfo).catch(() => setInfo({ dictation: { available: false }, openaiVoices: [], transcriber: { chosen: 'openai', openaiReady: false }, local: NO_LOCAL, realtime: { available: false } }))
    vd().micStatus().then(setMic).catch(() => {})
  }, [])
  useEffect(() => {
    refresh()
    vd().listVoices().then(setVoices).catch(() => {})
    vd().pttMode?.().then(setPttMode).catch(() => {})
    const off = vd().onWakeState?.((s) => setWakeNote(s.armed ? null : s.reason ?? null))
    window.addEventListener('focus', refresh)
    return () => { window.removeEventListener('focus', refresh); off?.(); stopSpeaking() }
  }, [refresh])

  const save = async (p: Partial<VoiceSettings>) => {
    setErr(null)
    const r = await update(p).catch((e) => ({ ok: false, error: errText(e) }))
    if (!r.ok) setErr(r.error ?? 'Could not save')
  }
  const saveKey = async () => {
    setBusy(true); setErr(null)
    try { await api.setProviderKey('openai', key.trim()); setKey(''); setKeying(false); refresh() } catch (e) { setErr(errText(e)) } finally { setBusy(false) }
  }
  if (!vs) return null

  const hasKey = !!info?.openaiVoices.length
  const handsFree = resolveHandsFree(vs.handsFree, hasKey)
  const natural = vs.engine === 'openai' && hasKey
  const value = natural ? OPENAI + vs.openaiVoice : vs.sayVoice ?? ''
  const pick = (v: string) => (v.startsWith(OPENAI) ? save({ engine: 'openai', tts: 'openai', openaiVoice: v.slice(OPENAI.length) }) : save({ engine: 'local', tts: 'local', sayVoice: v }))

  return (
    <div className="stack gap-3" role="group" aria-label="Voice">
      <span className="item-title">Voice</span>
      <div className="field">
        <div className="row gap-3">
          <span className={`dot ${info?.dictation.available ? 'ok' : 'bad'}`} aria-hidden="true" />
          <span className="grow">{!info ? 'Talk mode: checking' : info.dictation.available ? 'Talk mode: Ready' : 'Talk mode needs whisper.cpp or an OpenAI key'}</span>
          {info && !info.dictation.available && !keying && <button className="btn sm" onClick={() => setKeying(true)}>Add key</button>}
        </div>
        {keying && (
          <div className="row gap">
            <input aria-label="OpenAI API key" type="password" autoComplete="off" className="grow" placeholder="Paste OpenAI API key" value={key} onChange={(e) => setKey(e.target.value)} />
            <button className="btn sm primary" disabled={busy || key.trim().length < 8} aria-busy={busy} onClick={() => void saveKey()}>Save</button>
            <button className="btn sm ghost" onClick={() => { setKeying(false); setKey('') }}>Cancel</button>
          </div>
        )}
        {keying && <span className="hint">The key is stored encrypted on the server. Turn on Tweaker mode to manage all provider keys.</span>}
      </div>
      <Field label="Quick entry shortcut" error={err}>
        {(id) => <ShortcutField id={id} value={vs.shortcut} defaultValue={DEFAULT_VOICE_SETTINGS.shortcut} onChange={(s) => save({ shortcut: s })} />}
      </Field>
      <Field label="Push-to-talk fallback">
        {(id) => <ShortcutField id={id} ariaLabel="Push-to-talk shortcut" value={vs.pttShortcut} defaultValue={DEFAULT_VOICE_SETTINGS.pttShortcut} onChange={(s) => save({ pttShortcut: s })} />}
      </Field>
      <span className="hint">{pttMode === 'fn' ? 'Hold the fn (Globe) key to dictate into the open chat, then release to send.' : 'The fn key needs Input Monitoring. Press the shortcut to start, and press it again to send.'} {pttMode !== 'fn' && <button type="button" className="btn sm" onClick={() => void vd().openInputSettings?.()}>Input Monitoring</button>}</span>
      <Field label="Dictation">
        {(id) => (
          <>
            <select id={id} value={vs.stt} onChange={(e) => void save({ stt: e.target.value as VoiceEngineChoice })}>
              <option value="auto">Auto</option>
              <option value="local">whisper.cpp on this Mac</option>
              <option value="openai">OpenAI Whisper</option>
            </select>
            <span className="hint">whisper.cpp stays on this Mac. Private, free, and a little slower. The small English model downloads the first time.</span>
            <span className="hint">OpenAI Whisper sends the recording to OpenAI. Quicker, and billed to your key.</span>
            <span className="hint">Auto uses OpenAI when a key is saved, and whisper.cpp when there isn’t one. A choice you make here stays put when the key changes.</span>
          </>
        )}
      </Field>
      <TranscriberFields info={info} setInfo={setInfo} refresh={refresh} hideSelect />
      <Field label="Spoken replies">
        {(id) => (
          <>
            <select id={id} value={vs.tts} onChange={(e) => void save({ tts: e.target.value as VoiceEngineChoice })}>
              <option value="auto">Auto</option>
              <option value="openai">OpenAI</option>
              <option value="local">macOS voice</option>
            </select>
            <span className="hint">OpenAI sends the reply text out to make a natural voice, billed to your key. Audio starts as it arrives.</span>
            <span className="hint">The macOS voice stays on this Mac. Private, offline, and free.</span>
          </>
        )}
      </Field>
      <Field label="Hands-free mode">
        {(id) => (
          <>
            <select id={id} value={handsFree} onChange={(e) => void save({ handsFree: e.target.value as 's2s' | 'pipeline' })}>
              <option value="s2s" disabled={!!info && !hasKey}>Speech-to-speech</option>
              <option value="pipeline">Pipeline</option>
            </select>
            <span className="hint">Lower latency, most natural. Needs an OpenAI key; audio is sent to OpenAI.</span>
            {info && !hasKey && <span className="hint">Speech-to-speech needs an OpenAI key, so this uses Pipeline.</span>}
            <span className="hint">Can run more locally, and every step is visible as text. Higher latency.</span>
          </>
        )}
      </Field>
      <label className="check"><input type="checkbox" checked={vs.wake} onChange={(e) => void save({ wake: e.target.checked })} /> Wake word</label>
      <span className="hint">“Hey Boathouse” starts a hands-free session. Listening stays on this Mac and is off until you turn it on. macOS will ask for the microphone and on-device speech recognition. To use a different keyword, train an openWakeWord model or a Porcupine keyword and swap the phrase in the wake helper.</span>
      {wakeNote && <span className="hint" role="status">{wakeNote}</span>}
      <Field label="Voice">
        {(id) => (
          <>
            <div className="row gap">
              <select id={id} value={value} onChange={(e) => void pick(e.target.value)}>
                <optgroup label="Mac voices">
                  <option value="">System default</option>
                  {voices.map((v) => <option key={v.name} value={v.name}>{v.name} ({v.lang.replace('_', '-')})</option>)}
                </optgroup>
                {hasKey && <optgroup label="Natural (OpenAI)">{info!.openaiVoices.map((v) => <option key={v} value={OPENAI + v}>{v}</option>)}</optgroup>}
              </select>
              <button className="btn sm" onClick={() => void speak('Hello, this is how I sound.', vs)}>Play sample</button>
            </div>
            {natural && <span className="hint">Reply text is sent to OpenAI to make audio.</span>}
          </>
        )}
      </Field>
      <div className="field">
        <div className="row gap-3">
          <span className="grow item-title">Microphone</span>
          {mic && <span className={`badge ${mic === 'granted' ? 'ok' : ''}`}>{MIC_LABEL[mic]}</span>}
          {mic === 'not-determined' && <button className="btn sm" onClick={() => void vd().askMic().then(refresh)}>Allow</button>}
          {mic === 'denied' && <button className="btn sm" onClick={() => void vd().openMicSettings()}>Open System Settings</button>}
        </div>
      </div>
    </div>
  )
}

/** Voice engines (local vs OpenAI transcription, talk-mode engine) and spoken-turn options. Shown only on Settings > Models (Tweaker mode). */
export function VoiceAdvanced() {
  const [vs, update] = useVoiceSettings()
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const refresh = useCallback(() => { voiceInfo().then(setInfo).catch(() => {}) }, [])
  useEffect(refresh, [refresh])
  const save = async (p: Partial<VoiceSettings>) => {
    setErr(null)
    const r = await update(p).catch((e) => ({ ok: false, error: errText(e) }))
    if (!r.ok) setErr(r.error ?? 'Could not save')
  }
  if (!vs) return null
  return (
    <div className="stack gap-3" role="group" aria-label="Voice engines">
      <span className="item-title">Voice</span>
      <TranscriberFields info={info} setInfo={setInfo} refresh={refresh} />
      <Field label="Model for spoken turns" error={err}>
        {(id) => (
          <>
            <ModelPicker id={id} label="Model for spoken turns" value={vs.voiceModel} options={MODEL_MODES} onChange={(v) => void save({ voiceModel: v as VoiceModelMode })} />
            <span className="hint">{MODEL_HINT[vs.voiceModel]}</span>
          </>
        )}
      </Field>
      <Field label="Longest pause before I'm done speaking">
        {(id) => (
          <select id={id} value={PAUSES.includes(vs.vadSilenceMs) ? vs.vadSilenceMs : DEFAULT_VOICE_SETTINGS.vadSilenceMs} onChange={(e) => void save({ vadSilenceMs: Number(e.target.value) })}>
            {PAUSES.map((p) => <option key={p} value={p}>{p / 1000}s</option>)}
          </select>
        )}
      </Field>
    </div>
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
