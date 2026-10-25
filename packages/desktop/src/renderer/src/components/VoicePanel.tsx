import type { VoiceOverlayState, VoiceSettings } from '@boathouse/protocol'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { voiceInfo } from '../api'
import { useTalk } from './TalkProvider'
import { Icon } from './icons'
import { BoathouseMark } from '../ui'
import { useVoiceSettings, vd } from '../lib/voiceApi'
import { VOICE_THREAD_KEY, voiceThreadOpen, voiceThreadStored } from '../lib/pluginHost'
import { usePanel } from '../lib/talk/panel'
import { nearBottom } from '../lib/talk/scroll'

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
    const show = () => { if (s.active && s.agentId === agentId) setOpen(true) }
    window.addEventListener('voice-live-settings', show)
    return () => window.removeEventListener('voice-live-settings', show)
  }, [s.active, s.agentId, agentId])
  useEffect(() => {
    if (!open) return
    vd().listVoices().then(setVoices).catch(() => {})
    voiceInfo().then((i) => setOpenai(i.openaiVoices)).catch(() => {})
  }, [open])
  if (!s.active || s.agentId !== agentId) return null
  const mark = s.phase === 'speaking' ? 'working' : s.phase === 'thinking' ? 'thinking' : 'idle'
  const save = (p: Partial<VoiceSettings>) => { void update(p) }
  return (
    <div className="vover vover-dock" role="dialog" aria-label="Voice">
      <div className="vover-top">
        <BoathouseMark size={36} status={mark} />
        <span className="vover-mode">{s.listen === 'ptt' ? 'Push to talk' : 'Always listening'}</span>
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
            <input type="range" aria-label="Voice speed" min={120} max={220} step={5} value={vs.speechWpm} onChange={(e) => save({ speechWpm: Number(e.target.value) })} />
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
          <label className="field">Pause before I finish
            <select aria-label="Endpointing" value={vs.vadSilenceMs} onChange={(e) => save({ vadSilenceMs: Number(e.target.value) })}>
              {PAUSES.map((p) => <option key={p} value={p}>{p / 1000}s</option>)}
            </select>
          </label>
        </form>
      )}
      {thread && <VoiceLog lines={s.lines} />}
    </div>
  )
}
