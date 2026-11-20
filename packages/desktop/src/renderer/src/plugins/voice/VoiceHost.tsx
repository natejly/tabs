import { useEffect, useRef } from 'react'
import { emit, on } from '../../lib/bus'
import { createDictateHold, dictateShortcut } from '../../lib/dictateHold'
import { api, transcribe, voiceEnding, voiceInfo } from '../../api'
import { useApp } from '../../context'
import { showHelp } from '../../lib/helpme'
import { useEvents } from '../../useEvents'
import { cleanForSpeech } from '../../lib/speech'
import { speak } from '../../lib/speaker'
import { useVoiceSettings, vd } from './voiceApi'
import { getPanel, patchPanel, pushLine } from '../../lib/talk/panel'
import { LocalFallbackBanner } from '../../components/LocalFallbacks'
import { clipToWav } from '../../lib/talk/wav'
import { dictationEngine, getPttRecording, markTurn, setPttRecording, setWakeArmed, shouldPlayTts, spokenVoice, takeTurn } from '../../lib/voiceRoute'
import { useTalk } from '../../components/TalkProvider'

type Win = Window & { __voice?: { down(): void; up(): void }; __voiceMockAudio?: boolean }

/** Push-to-talk, the wake word, and spoken replies for turns that are not already inside a hands-free call. */
export function VoiceHost() {
  const { selected, view, page } = useApp()
  const place = useRef({ view, page })
  place.current = { view, page }
  const talk = useTalk()
  const [settings] = useVoiceSettings()
  const agentId = useRef<string | null>(null)
  agentId.current = selected?.id ?? null
  const talkOn = useRef(false)
  talkOn.current = talk.active
  const rec = useRef<MediaRecorder | null>(null)
  const chunks = useRef<Blob[]>([])
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  const starting = useRef(false)
  const forAgent = useRef<string | null>(null)
  const begin = async (override?: string) => {
    if (talkOn.current || rec.current || getPanel().muted) return
    const id = override ?? agentId.current
    if (!id) return
    forAgent.current = id
    const mock = (window as Win).__voiceMockAudio
    if (mock) { chunks.current = []; setPttRecording(true, id); return }
    starting.current = true
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4'
      const mr = new MediaRecorder(stream, { mimeType: mime })
      chunks.current = []
      mr.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data) }
      mr.start()
      rec.current = mr
      setPttRecording(true, id)
    } catch { setPttRecording(false) } finally { starting.current = false }
  }
  const finish = async (cancel = false) => {
    const id = forAgent.current ?? agentId.current
    forAgent.current = null
    setPttRecording(false)
    const mr = rec.current
    rec.current = null
    const mock = (window as Win).__voiceMockAudio
    let blob: Blob | null = null
    if (mock) blob = new Blob([new Uint8Array(16)], { type: 'audio/wav' })
    else if (mr) {
      blob = await new Promise<Blob>((resolve) => {
        mr.onstop = () => { mr.stream.getTracks().forEach((t) => t.stop()); resolve(new Blob(chunks.current, { type: mr.mimeType || 'audio/webm' })) }
        if (mr.state !== 'inactive') mr.stop(); else resolve(new Blob())
      })
    }
    if (cancel || !id || !blob || !blob.size) return
    const s = settingsRef.current
    const info = await voiceInfo().catch(() => null)
    const engine = dictationEngine(s?.stt ?? 'auto', !!info?.transcriber.openaiReady, !!info?.local.ready)
    if (!engine) return
    let text = ''
    try { text = (await transcribe(engine === 'local' ? await clipToWav(blob).catch(() => blob) : blob, { engine })).trim() } catch { return }
    if (!text) return
    // Fn hold dictates into the focused composer; it never sends.
    emit('dictate-insert', { agentId: id, text })
    return
  }

  useEffect(() => {
    const hold = createDictateHold({ start: () => void begin(), stop: () => void finish(), cancel: () => void finish(true) })
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Fn' && e.key !== 'Unidentified') hold.key()
      // ⌘D / Esc end a recording even after focus left the composer (which handles its own keys); else the mic stays open.
      if (!getPttRecording() || (e.target as Element | null)?.matches?.('textarea[aria-label="Message"]')) return
      const dk = dictateShortcut(e, /Mac/.test(navigator.platform), true)
      if (dk) { e.preventDefault(); emit(dk === 'toggle' ? 'dictate-toggle' : 'dictate-cancel', forAgent.current ?? agentId.current) }
    }
    window.addEventListener('keydown', onKey, true)
    const offToggle = on('dictate-toggle', (d) => {
      if (starting.current) return
      if (rec.current || getPttRecording()) void finish(); else void begin(d as string)
    })
    const offCancel = on('dictate-cancel', () => void finish(true))
    const offPtt = vd().onPtt?.((phase) => { if (phase === 'down') hold.down(); else if (phase === 'cancel') { hold.key(); hold.up() } else hold.up() })
    const offWake = vd().onWake?.(() => {
      const id = agentId.current
      if (!id || talkOn.current) return
      markTurn(id, 'wake', '')
      void talk.start(id)
    })
    const offState = vd().onWakeState?.((s) => setWakeArmed(s.armed))
    const w = window as Win
    w.__voice = { down: () => void begin(), up: () => void finish() }
    return () => { window.removeEventListener('keydown', onKey, true); offToggle(); offCancel(); offPtt?.(); offWake?.(); offState?.(); delete w.__voice; rec.current?.stream.getTracks().forEach((t) => t.stop()); setPttRecording(false) }
  }, [talk])

  useEvents({
    agentId: selected?.id,
    onMessage: (m) => {
      if (!selected || m.channel !== 'entry') return
      const b = m.data.body
      if (b.kind === 'tool_call' && b.name === 'voice_speak' && b.status === 'done' && !talkOn.current) {
        const text = (b.input as { text?: string } | null)?.text
        const turn = takeTurn(selected.id)
        if (!turn || turn.origin === 'handsfree') return
        if (text?.trim() && settingsRef.current) void speak(cleanForSpeech(text), settingsRef.current)
        return
      }
      if (b.kind !== 'assistant_text' || b.streaming) return
      const turn = takeTurn(selected.id)
      if (!turn || !settingsRef.current) return
      if (talkOn.current || turn.origin === 'handsfree') return
      const said = cleanForSpeech(b.text)
      if (said) pushLine('assistant', said)
      if (!talkOn.current) patchPanel({ active: false, phase: 'listening' })
      if (shouldPlayTts(turn.origin, turn.text, talkOn.current) && !getPanel().muted) void speak(said, settingsRef.current)
    },
  }, [selected?.id])
  return <LocalFallbackBanner />
}
