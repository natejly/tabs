import { SETTINGS_PATHS } from '@boathouse/protocol'
import { useEffect, useRef } from 'react'
import { errText, transcribe, voiceInfo } from '../../api'
import { appleLocale, appleTranscribe } from '../../lib/appleSpeech'
import { useApp } from '../../context'
import { emit, on } from '../../lib/bus'
import { MAX_DICTATION_MS, PARTIAL_EVERY_MS, clipEngine, dictateShortcut, getDictation, setDictation } from '../../lib/dictation'
import { showToast } from '../../lib/toast'
import { clipToWav } from '../../lib/wav'
import { t } from '../../../../shared/i18n'

type Win = Window & { __voiceMockAudio?: boolean }
interface Live { target: string; engine: 'local' | 'openai' | 'apple'; locale?: string; mr: MediaRecorder | null; chunks: Blob[]; timers: ReturnType<typeof setTimeout>[]; busy: boolean; gen: number }

/** Records one clip at a time for whichever message box asked (`dictate-toggle`), shows rolling partials while it runs (local engine only: a cloud engine would bill every partial), and hands the final words back as `dictate-insert`. Never sends. */
export function DictationHost() {
  const { settings } = useApp()
  const streaming = useRef(settings.voiceStreaming)
  streaming.current = settings.voiceStreaming
  const language = useRef(settings.voiceLanguage)
  language.current = settings.voiceLanguage
  const live = useRef<Live | null>(null)
  const starting = useRef(false)

  useEffect(() => {
    const clip = async (l: Live): Promise<Blob> => {
      const blob = new Blob(l.chunks, { type: l.mr?.mimeType || 'audio/webm' })
      return l.engine === 'local' ? clipToWav(blob).catch(() => blob) : blob
    }
    const begin = async (target: string) => {
      if (live.current || starting.current) return
      starting.current = true
      try {
        const info = await voiceInfo().catch(() => null)
        // This Mac's own recogniser, when the owner chose it in Settings > Voice and macOS supports the language.
        const apple = window.desktop.appleSpeech
        const prefs = apple ? await apple.getSettings().catch(() => null) : null
        const locale = apple && prefs?.on ? appleLocale(prefs, language.current, navigator.language, await apple.available().catch(() => [])) : null
        const engine = locale ? 'apple' : info ? clipEngine(info) : null
        if (!engine) { showToast(info?.dictation.reason === 'no_key' ? `Add an OpenAI key or set up local speech in ${SETTINGS_PATHS.voice}` : `Set up speech to text in ${SETTINGS_PATHS.voice}`, { id: 'dictate-setup' }); return }
        const l: Live = { target, engine, ...(locale ? { locale } : {}), mr: null, chunks: [], timers: [], busy: false, gen: 0 }
        if (!(window as Win).__voiceMockAudio) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
          const mr = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/mp4' })
          mr.ondataavailable = (e) => { if (e.data.size) l.chunks.push(e.data) }
          mr.start(250)
          l.mr = mr
        }
        live.current = l
        setDictation({ target })
        l.timers.push(setTimeout(() => void finish(false), MAX_DICTATION_MS))
        if (engine === 'local' && streaming.current && l.mr) {
          const tick = setInterval(async () => {
            if (live.current !== l || l.busy || !l.chunks.length) return
            l.busy = true
            const g = ++l.gen
            try {
              const text = (await transcribe(await clip(l), { partial: true, engine })).trim()
              if (live.current === l && g === l.gen) setDictation({ target, partial: text })
            } catch { /* a missed partial only costs the preview */ } finally { l.busy = false }
          }, PARTIAL_EVERY_MS)
          l.timers.push(tick as unknown as ReturnType<typeof setTimeout>)
        }
      } catch (e) {
        setDictation({ target: null })
        showToast(/denied|permission|NotAllowed/i.test(errText(e)) ? 'Tabs cannot use the microphone. Allow it in System Settings > Privacy & Security > Microphone.' : errText(e), { id: 'dictate-mic' })
      } finally { starting.current = false }
    }
    const finish = async (cancel: boolean) => {
      const l = live.current
      if (!l) return
      live.current = null
      l.timers.forEach((t) => { clearTimeout(t); clearInterval(t) })
      setDictation({ target: null })
      let blob: Blob
      if (!l.mr) blob = new Blob([new Uint8Array(16)], { type: 'audio/wav' })
      else {
        const mr = l.mr
        blob = await new Promise<Blob>((resolve) => {
          mr.onstop = () => { mr.stream.getTracks().forEach((t) => t.stop()); resolve(new Blob(l.chunks, { type: mr.mimeType || 'audio/webm' })) }
          if (mr.state !== 'inactive') mr.stop(); else resolve(new Blob())
        })
        if (l.engine === 'local') blob = await clipToWav(blob).catch(() => blob)
      }
      if (cancel || !blob.size) return
      try {
        const text = l.engine === 'apple' ? await appleTranscribe(blob, l.locale!) : (await transcribe(blob, { engine: l.engine })).trim()
        if (text) emit('dictate-insert', { agentId: l.target, text })
        else showToast(t('Didn\'t catch anything. Try again closer to the microphone.'), { id: 'dictate-empty' })
      } catch (e) { showToast(errText(e), { id: 'dictate-fail' }) }
    }
    const offToggle = on('dictate-toggle', (d) => { if (live.current) void finish(false); else void begin(String(d)) })
    const offCancel = on('dictate-cancel', () => void finish(true))
    // ⌘D and Esc still end a recording after focus left the box that started it.
    const onKey = (e: KeyboardEvent) => {
      if (!live.current || (e.target as Element | null)?.closest?.('[data-dictate]')) return
      const k = dictateShortcut(e, /Mac/.test(navigator.platform), true)
      if (k) { e.preventDefault(); void finish(k === 'cancel') }
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true); offToggle(); offCancel(); const l = live.current; live.current = null; l?.timers.forEach((t) => { clearTimeout(t); clearInterval(t) }); l?.mr?.stream.getTracks().forEach((t) => t.stop()); if (getDictation().target) setDictation({ target: null }) }
  }, [])
  return null
}
