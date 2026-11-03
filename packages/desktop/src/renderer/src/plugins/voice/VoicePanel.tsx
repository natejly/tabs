import type { VoiceOverlayState, VoiceSettings } from '@boathouse/protocol'
import { MAX_WPM, MIN_WPM } from '@boathouse/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { voiceInfo } from '../../api'
import { useTalk } from '../../components/TalkProvider'
import { Icon } from '../../components/icons'
import { BoathouseMark } from '../../ui'
import { outputLevel } from '../../lib/speaker'
import { useVoiceSettings, vd } from './voiceApi'
import { VOICE_THREAD_KEY, voiceThreadOpen, voiceThreadStored } from '../../lib/pluginHost'
import { pushLine, usePanel } from '../../lib/talk/panel'
import { nearBottom } from '../../lib/talk/scroll'
import { WAVE_BARS, waveLevels, waveSource, type WaveSource } from '../../lib/talk/wave'

type WaveWin = Window & { __voiceMockAudio?: boolean; __voiceWave?: { mic?: number; out?: number }; __voicePush?: (who: 'user' | 'assistant' | 'status', text: string) => void }

/** A few bars. Mic level while you talk, playback level while the Bot talks, flat otherwise. */
export function VoiceWave() {
  const { level } = useTalk()
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const hist = Array<number>(WAVE_BARS).fill(0)
    let raf = 0
    const tick = () => {
      const w = window as WaveWin
      const live = waveLevels({ mic: level.current, out: outputLevel() }, w.__voiceMockAudio ? w.__voiceWave : null)
      const src: WaveSource = waveSource(live.mic, live.out)
      const v = Math.min(1, (src === 'agent' ? live.out : src === 'user' ? live.mic : 0) * 8)
      hist.push(v)
      hist.shift()
      el.dataset.source = src
      for (let i = 0; i < WAVE_BARS; i++) (el.children[i] as HTMLElement).style.transform = `scaleY(${0.2 + (hist[i] ?? 0) * 0.8})`
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [level])
  return (
    <span className="vover-wave" ref={ref} data-source="idle" aria-hidden="true">
      {Array.from({ length: WAVE_BARS }, (_, i) => <i key={i} />)}
    </span>
  )
}

const PAUSES = [300, 500, 700, 1000, 1500, 2000]

/** Collapsed until the chat icon is pressed. The choice lasts for this window session. */
export function useVoiceThread(): [boolean, () => void] {
  const [open, setOpen] = useState(() => voiceThreadOpen(typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(VOICE_THREAD_KEY)))
  const toggle = () => setOpen((v) => {
    const n = !v
    sessionStorage.setItem(VOICE_THREAD_KEY, voiceThreadStored(n))
    return n
  })
  return [open, toggle]
}

export function VoiceThreadButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return <button type="button" className="btn ghost icon" aria-label="Voice thread" aria-pressed={open} onClick={onToggle}><Icon name="chat" size={18} /></button>
}

/** The voice thread. Follows the newest line unless the reader has scrolled up. */
export function VoiceLog({ lines }: { lines: VoiceOverlayState['lines'] }) {
  const ref = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const onScroll = () => {
    const el = ref.current
    if (el) stick.current = nearBottom(el)
  }
  useLayoutEffect(() => {
    const el = ref.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [lines])
  return (
    <div className="vover-log" ref={ref} onScroll={onScroll} role="log" aria-live="polite">
      {lines.map((l) => l.who === 'status'
        ? <p key={l.id} className="vover-status hint">{l.text}</p>
        : <div key={l.id} className={l.who === 'user' ? 'vover-user' : 'vover-bot'}><span className={l.who === 'user' ? 'bubble user' : 'bubble'}>{l.text}</span></div>)}
    </div>
  )
}

/** Hands-free call, drawn inside the chat. Settings here are the live voice, not the app Settings. */
export function VoicePanel({ agentId }: { agentId: string }) {
  const s = usePanel()
  const talk = useTalk()
  const [vs, update] = useVoiceSettings()
  const [open, setOpen] = useState(false)
  const [thread, toggleThread] = useVoiceThread()
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>([])
  const [openai, setOpenai] = useState<string[]>([])
  useEffect(() => {
    const w = window as WaveWin
    if (!w.__voiceMockAudio) return
    w.__voicePush = (who, text) => pushLine(who, text)
    return () => { delete w.__voicePush }
  }, [])
  useEffect(() => {
    if (!open) return
    vd().listVoices().then(setVoices).catch(() => {})
    voiceInfo().then((i) => setOpenai(i.openaiVoices)).catch(() => {})
  }, [open])
  if (!s.active || s.agentId !== agentId) return null
  const mark = s.phase === 'thinking' ? 'thinking' : 'idle'
  const save = (p: Partial<VoiceSettings>) => { void update(p) }
  return (
    <div className="vover vover-dock" role="dialog" aria-label="Voice">
      <div className="vover-top">
        <BoathouseMark size={36} status={mark} talking={s.phase === 'speaking'} />
        <span className="vover-mode">{s.listen === 'ptt' ? 'Push to talk' : null}<VoiceWave /></span>
        <div className="vover-actions">
          <button type="button" className="btn ghost icon" aria-label="Settings" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Icon name="settings" size={18} /></button>
          <VoiceThreadButton open={thread} onToggle={toggleThread} />
          <button type="button" className={`btn ghost icon${s.muted ? ' on' : ''}`} aria-label={s.muted ? 'Unmute' : 'Mute'} aria-pressed={s.muted} onClick={() => talk.mute(!s.muted)}><Icon name="mic" size={18} /></button>
          <button type="button" className="btn icon end-call" aria-label="End call" onClick={() => talk.end('owner')}><Icon name="x" size={18} /></button>
        </div>
      </div>
      {open && vs && (
        <form className="vover-set" aria-label="Voice settings" onSubmit={(e) => e.preventDefault()}>
          <label className="field">Speed
            <input type="range" aria-label="Voice speed" min={MIN_WPM} max={MAX_WPM} step={5} value={vs.speechWpm} onChange={(e) => save({ speechWpm: Number(e.target.value) })} />
            <span className="hint">{vs.speechWpm} words per minute</span>
          </label>
          <label className="field">Voice
            <select aria-label="Voice" value={vs.tts === 'local' ? vs.sayVoice ?? '' : `openai:${vs.openaiVoice}`} onChange={(e) => {
              const v = e.target.value
              if (v.startsWith('openai:')) save({ tts: 'openai', engine: 'openai', openaiVoice: v.slice(7) })
              else save({ tts: 'local', engine: 'local', sayVoice: v || undefined })
            }}>
              <option value="">System voice</option>
              {voices.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
              {(openai.length ? openai : [vs.openaiVoice]).map((v) => <option key={v} value={`openai:${v}`}>{v}</option>)}
            </select>
          </label>
          <label className="field">Pause before done
            <select aria-label="Pause before done" value={vs.vadSilenceMs} onChange={(e) => save({ vadSilenceMs: Number(e.target.value) })}>
              {PAUSES.map((p) => <option key={p} value={p}>{p / 1000}s</option>)}
            </select>
          </label>
        </form>
      )}
      {thread && <VoiceLog lines={s.lines} />}
    </div>
  )
}
