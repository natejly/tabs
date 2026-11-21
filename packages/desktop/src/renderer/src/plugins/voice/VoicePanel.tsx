import type { VoiceSettings } from '@boathouse/protocol'
import { MAX_WPM, MIN_WPM, mateFor } from '@boathouse/protocol'
import type { Agent } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { voiceInfo } from '../../api'
import { useTalk } from '../../components/TalkProvider'
import { Icon } from '../../components/icons'
import { outputLevel } from '../../lib/speaker'
import { useVoiceSettings, vd } from './voiceApi'
import { VOICE_THREAD_KEY, voiceThreadOpen, voiceThreadStored } from './thread'
import { pushLine, usePanel } from '../../lib/talk/panel'
import { Crewmate, seedFromId } from '../../components/crewmate'
import { useApp } from '../../context'
import { CALL_VIEW, callStage } from '../../lib/talk/callView'
import { CallScreen } from './CallScreen'
import { VoiceLog } from './VoiceLog'
import { WAVE_BARS, waveLevels, waveSource, type WaveSource } from '../../lib/talk/wave'
import { Button } from '../../ui'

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
  return <Button type="button" aria-label="Voice thread" aria-pressed={open} onClick={onToggle} variant="ghost" className="icon"><Icon name="chat" size={18} /></Button>
}

export { VoiceLog }

/** Live voice: speed, voice and how long a pause ends a turn. Shared by the call screen and the compact dock. */
function CallSettings({ className }: { className?: string }) {
  const [vs, update] = useVoiceSettings()
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>([])
  const [openai, setOpenai] = useState<string[]>([])
  useEffect(() => {
    vd().listVoices().then(setVoices).catch(() => {})
    voiceInfo().then((i) => setOpenai(i.openaiVoices)).catch(() => {})
  }, [])
  if (!vs) return null
  const save = (p: Partial<VoiceSettings>) => { void update(p) }
  return (
    <form className={className ?? 'vover-set'} aria-label="Voice settings" onSubmit={(e) => e.preventDefault()}>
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
  )
}

/** After hang-up the call screen stays up this long showing "Finished", with Call again. */
const ENDED_MS = 2200

/** Hands-free call, drawn inside the chat: the call screen (the Bot large, state, captions, controls, transcript drawer), or the compact dock after "Switch to text". */
export function VoicePanel({ agentId }: { agentId: string }) {
  const s = usePanel()
  const talk = useTalk()
  const { agents } = useApp()
  const [settings, setSettings] = useState(false)
  const [thread, toggleThread] = useVoiceThread()
  const [minimized, setMinimized] = useState(false)
  const [ended, setEnded] = useState(false)
  const was = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => {
    const w = window as WaveWin
    if (!w.__voiceMockAudio) return
    w.__voicePush = (who, text) => pushLine(who, text)
    return () => { delete w.__voicePush }
  }, [])
  useEffect(() => {
    if (s.active && !was.current) { clearTimeout(timer.current); setEnded(false); setMinimized(false); setSettings(false) }
    if (!s.active && was.current && s.agentId === agentId) { setEnded(true); clearTimeout(timer.current); timer.current = setTimeout(() => setEnded(false), ENDED_MS) }
    was.current = s.active
  }, [s.active, s.agentId, agentId])
  useEffect(() => () => clearTimeout(timer.current), [])
  if (!(s.active || ended) || s.agentId !== agentId) return null
  const agent: Pick<Agent, 'id' | 'name' | 'avatar' | 'isMain'> = agents.find((a) => a.id === agentId) ?? { id: agentId, name: 'Bot', isMain: false }
  if (s.active && minimized) {
    const stage = callStage(s.phase, s.muted, false)
    const v = CALL_VIEW[stage]
    const c = mateFor(agent.id, agent.avatar, agent.isMain)
    return (
      <div className="vover vover-dock" role="dialog" aria-label="Voice">
        <div className="vover-top">
          <Crewmate shape={c.shape} color={c.color} mood={v.mood} talk={v.talk} size={36} seed={seedFromId(agent.id)} track={false} label={`${agent.name}, ${stage}`} />
          <span className="vover-mode">{s.listen === 'ptt' ? 'Push to talk' : null}<VoiceWave /></span>
          <div className="vover-actions">
            <Button type="button" aria-label="Settings" aria-expanded={settings} onClick={() => setSettings((v) => !v)} variant="ghost" className="icon"><Icon name="settings" size={18} /></Button>
            <VoiceThreadButton open={thread} onToggle={toggleThread} />
            <Button type="button" aria-label="Expand call" onClick={() => setMinimized(false)} variant="ghost" className="icon"><Icon name="expand" size={18} /></Button>
            <Button type="button" aria-label={s.muted ? 'Unmute' : 'Mute'} aria-pressed={s.muted} onClick={() => talk.mute(!s.muted)} variant="ghost" className={`icon${s.muted ? ' on' : ''}`}><Icon name="mic" size={18} /></Button>
            <Button type="button" aria-label="End call" onClick={() => talk.end('owner')} className="icon end-call"><Icon name="x" size={18} /></Button>
          </div>
        </div>
        {settings && <CallSettings />}
        {thread && <VoiceLog lines={s.lines} />}
      </div>
    )
  }
  return <CallScreen agent={agent} ended={!s.active} drawer={thread} onDrawer={toggleThread} onText={() => setMinimized(true)} onSettings={() => setSettings((v) => !v)} settings={settings ? <CallSettings className="call-settings" /> : null} />
}
