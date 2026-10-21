import type { MicStatus } from '@grokbot/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { transcribe, voiceInfo, type VoiceInfo } from '../api'
import { micHint, type MicHint } from './micHint'
import { analyserLevel, createRecorder, type RecorderState } from './recorder'
import { vd } from './voiceApi'

/** Mic button logic shared by the composer and quick entry: availability, the permission flow, and the recorder. */
export function useDictation(o: { onText(text: string): void; onNotice(msg: string): void; resetKey?: string }) {
  const [info, setInfo] = useState<VoiceInfo | null>(null)
  const [mic, setMic] = useState<MicStatus>('granted')
  const [state, setState] = useState<RecorderState>('idle')
  const [showHint, setShowHint] = useState(false)
  const [level, setLevel] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const cb = useRef(o)
  cb.current = o

  const refresh = useCallback(() => {
    voiceInfo().then(setInfo).catch(() => setInfo({ dictation: { available: false }, openaiVoices: [] }))
    vd().micStatus().then((s) => { setMic(s); if (s === 'granted') setShowHint(false) }).catch(() => {})
  }, [])
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  const rec = useRef<ReturnType<typeof createRecorder>>()
  rec.current ??= createRecorder({
    getStream: () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }),
    MediaRecorderCtor: MediaRecorder as never,
    now: Date.now,
    transcribe,
    createLevel: analyserLevel,
    onChange: setState,
    onText: (t) => (t.trim() ? cb.current.onText(t.trim()) : cb.current.onNotice("Didn't catch that")),
    onError: (e) => cb.current.onNotice(e.name === 'NotFoundError' || e.name === 'NotAllowedError' || /Requested device/i.test(e.message) ? 'No microphone found' : e.message || "Couldn't transcribe that"),
  })
  const r = rec.current

  // Every exit path releases the mic: unmount, Bot switch, window blur, Esc.
  useEffect(() => {
    const stop = () => r.cancel()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && r.state === 'recording') { e.preventDefault(); r.cancel() } }
    window.addEventListener('blur', stop)
    window.addEventListener('keydown', key)
    return () => { window.removeEventListener('blur', stop); window.removeEventListener('keydown', key); r.cancel() }
  }, [r, o.resetKey])

  useEffect(() => {
    if (state !== 'recording') { setLevel(0); setElapsed(0); return }
    const t0 = Date.now()
    const h = setInterval(() => { setLevel(r.level()); setElapsed(Date.now() - t0) }, 80)
    return () => clearInterval(h)
  }, [state, r])

  const hint: MicHint | null = info ? micHint({ dictation: info.dictation, mic }) : null
  const usable = !!info?.dictation.available && (mic === 'granted' || mic === 'not-determined')

  const down = useCallback(async () => {
    if (!info?.dictation.available || mic === 'denied' || mic === 'restricted') return setShowHint(true)
    if (mic === 'granted') return r.pointerDown()
    setShowHint(true)
    const ok = await vd().askMic().catch(() => false)
    refresh()
    if (ok) { setShowHint(false); void r.start() }
  }, [info, mic, r, refresh])

  return {
    state, level, elapsed, usable, hint: showHint ? hint : null, tip: hint?.text ?? null,
    down, up: () => r.pointerUp(), cancel: () => r.cancel(),
    /** Keyboard activation (a click with no pointer): toggle. */
    toggle: () => (r.state === 'recording' ? void r.stop() : void down()),
    openSettings: () => void vd().openMicSettings(),
  }
}
