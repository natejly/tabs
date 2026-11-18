import { mateFor } from '@boathouse/protocol'
import type { Agent } from '@boathouse/protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Crewmate, seedFromId } from '../../components/crewmate'
import { Icon } from '../../components/icons'
import { useTalk } from '../../components/TalkProvider'
import { botStyleOf } from '../../lib/botColor'
import { outputLevel } from '../../lib/speaker'
import { CALL_VIEW, callClock, callStage, ringScale, type CallStage } from '../../lib/talk/callView'
import { usePanel } from '../../lib/talk/panel'
import { waveLevels, waveSource } from '../../lib/talk/wave'
import { VoiceLog } from './VoiceLog'
import { Button } from '../../ui'

type WaveWin = Window & { __voiceMockAudio?: boolean; __voiceWave?: { mic?: number; out?: number } }
const BARS = 21
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** The talking Bot's character, big, with the soft ring behind it. The ring follows the owner's live mic level; with reduced motion it stays put and only its glow follows the level (a static meter). */
function CallStageArt({ agent, stage, size }: { agent: Pick<Agent, 'id' | 'name' | 'avatar' | 'isMain'>; stage: CallStage; size: number }) {
  const { level } = useTalk()
  const ring = useRef<HTMLDivElement>(null)
  const ring2 = useRef<HTMLDivElement>(null)
  const v = CALL_VIEW[stage]
  useEffect(() => {
    const a = ring.current, b = ring2.current
    if (!a || !b) return
    if (!v.ring) { a.style.opacity = b.style.opacity = '0'; return }
    const reduced = reducedMotion()
    let raf = 0
    const tick = () => {
      const rms = (window as WaveWin).__voiceMockAudio ? ((window as WaveWin).__voiceWave?.mic ?? level.current) : level.current
      const k = Math.min(1, rms * 8)
      a.style.transform = `scale(${ringScale(rms, reduced)})`
      b.style.transform = `scale(${ringScale(rms * 0.6, reduced)})`
      a.style.opacity = String(0.4 + 0.6 * k)
      b.style.opacity = String(0.2 + 0.5 * k)
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [v.ring, level])
  const c = mateFor(agent.id, agent.avatar, agent.isMain)
  return (
    <div className="call-art" data-stage={stage} style={{ width: size * 1.5, height: size * 1.3 }}>
      <div className="call-ring" ref={ring} style={{ width: size * 1.21, height: size * 1.21 }} />
      <div className="call-ring call-ring2" ref={ring2} style={{ width: size * 1.4, height: size * 1.4 }} />
      <Crewmate shape={c.shape} color={c.color} mood={v.mood} talk={v.talk} size={size} seed={seedFromId(agent.id)} photo={agent.avatar?.photo} label={`${agent.name}, ${stage}`} />
    </div>
  )
}

/** Level bars: the owner's mic while listening, the Bot's playback while it speaks. Flat otherwise. */
function CallBars({ stage }: { stage: CallStage }) {
  const { level } = useTalk()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const hist = Array<number>(BARS).fill(0)
    let raf = 0
    const tick = () => {
      const w = window as WaveWin
      const live = waveLevels({ mic: level.current, out: outputLevel() }, w.__voiceMockAudio ? w.__voiceWave : null)
      const src = waveSource(live.mic, live.out)
      hist.push(Math.min(1, (src === 'agent' ? live.out : src === 'user' ? live.mic : 0) * 8))
      hist.shift()
      for (let i = 0; i < BARS; i++) (el.children[i] as HTMLElement).style.transform = `scaleY(${0.14 + (hist[i] ?? 0) * 0.86})`
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [level])
  return <div className="call-bars" ref={ref} data-stage={stage} role="img" aria-label={stage === 'speaking' ? 'Bot voice level' : 'Your voice level'}>{Array.from({ length: BARS }, (_, i) => <i key={i} />)}</div>
}

const Handset = () => <svg width="22" height="10" viewBox="0 0 22 10" aria-hidden="true"><path d="M1 7 C1 3 6 1 11 1 C16 1 21 3 21 7 L21 9 L16 9 L16 6 C13 5 9 5 6 6 L6 9 L1 9 Z" fill="currentColor" /></svg>
const Captions = () => <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden="true"><rect x="0" y="1" width="20" height="14" rx="4" fill="currentColor" /><rect x="3" y="5" width="5" height="2" rx="1" fill="var(--bg)" /><rect x="10" y="5" width="7" height="2" rx="1" fill="var(--bg)" /><rect x="3" y="9" width="8" height="2" rx="1" fill="var(--bg)" /></svg>

/** The call screen: the talking Bot large in the middle of the chat, its state under it, the controls, and a transcript drawer. */
export function CallScreen({ agent, ended, drawer, onDrawer, onText, onSettings, settings }: {
  agent: Pick<Agent, 'id' | 'name' | 'avatar' | 'isMain'>
  ended: boolean
  drawer: boolean
  onDrawer: () => void
  onText: () => void
  onSettings: () => void
  settings?: ReactNode
}) {
  const s = usePanel()
  const talk = useTalk()
  const [captions, setCaptions] = useState(true)
  const stage = callStage(s.phase, s.muted, ended)
  const v = CALL_VIEW[stage]
  // The clock ticks while the call is live and freezes on the last value when it ends.
  const [ms, setMs] = useState(() => (talk.startedAt ? Date.now() - talk.startedAt : 0))
  useEffect(() => {
    if (ended || !talk.startedAt) return
    const tick = () => setMs(Date.now() - talk.startedAt)
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [ended, talk.startedAt])
  const showCaption = captions && stage === 'speaking' && !!s.caption
  return (
    <div className="call" style={botStyleOf(agent)} role="dialog" aria-label={`Voice call with ${agent.name}`}>
      <div className="call-main">
        <header className="call-head">
          <Crewmate shape={mateFor(agent.id, agent.avatar, agent.isMain).shape} color={mateFor(agent.id, agent.avatar, agent.isMain).color} mood={v.mood} size={28} seed={seedFromId(agent.id)} track={false} photo={agent.avatar?.photo} label={agent.name} />
          <div className="call-who"><b>Voice call with {agent.name}</b><span>Voice thread · stays out of the main chat</span></div>
          <span className="call-clock">{callClock(ms)}</span>
          <span className="call-live" data-tone={v.live.tone}><i />{v.live.text}</span>
          <Button type="button" aria-label="Voice settings" onClick={onSettings} variant="ghost" className="icon"><Icon name="settings" size={18} /></Button>
          {!drawer && <button type="button" className="call-btn small" onClick={onDrawer}>Show transcript</button>}
        </header>
        {settings}
        <div className="call-body">
          <CallStageArt agent={agent} stage={stage} size={280} />
          <div className="call-state">
            <div className="call-label">{stage === 'listening' ? `${v.label} · ${agent.name}` : v.label}</div>
            <div className="call-meter">
              {v.bars && <CallBars stage={stage} />}
              {v.dots && <div className="call-dots" role="img" aria-label={`${agent.name} is working it out`}><i /><i /><i /></div>}
              {stage === 'muted' && <div className="call-muted"><Icon name="mic" size={18} />Muted</div>}
            </div>
            <div className="call-caption" role="status" aria-live="polite">{showCaption ? s.caption : null}</div>
          </div>
        </div>
        <footer className="call-controls">
          <button type="button" className="call-btn" data-on={s.muted} aria-pressed={s.muted} disabled={ended} onClick={() => talk.mute(!s.muted)}><Icon name="mic" size={18} />{s.muted ? 'Unmute' : 'Mute'}</button>
          <button type="button" className="call-btn" data-on={captions} aria-pressed={captions} onClick={() => setCaptions((c) => !c)}><Captions />Captions</button>
          <button type="button" className="call-btn" onClick={onText}><Icon name="chat" size={18} />Switch to text</button>
          {ended
            ? <button type="button" className="call-btn call-end" onClick={() => void talk.start(agent.id)}><Handset />Call again</button>
            : <button type="button" className="call-btn call-end" onClick={() => talk.end('owner')}><Handset />End</button>}
        </footer>
      </div>
      {drawer && (
        <aside className="call-drawer" aria-label="Transcript">
          <div className="call-drawer-head"><b>Transcript</b><Button type="button" aria-label="Collapse transcript" onClick={onDrawer} variant="ghost" className="icon"><Icon name="chevron" size={16} /></Button></div>
          <VoiceLog lines={s.lines} />
          <p className="call-drawer-note">The last few turns of this call. Quick questions are answered here; real work is posted to the main chat as one line.</p>
        </aside>
      )}
    </div>
  )
}
