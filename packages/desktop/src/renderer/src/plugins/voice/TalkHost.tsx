import { SETTINGS_PATHS } from '@boathouse/protocol'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errText, voiceCall, voiceInfo } from '../../api'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { Icon } from '../../components/icons'
import { useApp } from '../../context'
import { on } from '../../lib/bus'
import { clipEngine } from '../../lib/dictation'
import { CALL_VIEW, callClock, callStage } from '../../lib/talk/callView'
import { openCall, type Call } from '../../lib/talk/call'
import { getPanel, patchPanel, usePanel } from '../../lib/talk/panel'
import { showToast } from '../../lib/toast'
import { Button } from '../../ui'
import { useEvents } from '../../useEvents'
import { t } from '../../../../shared/i18n'
import './talk.css'
import { isMac } from '../../components/ShortcutList'

type Win = Window & { __voiceMockAudio?: boolean }
const BARS = 15

/** Level bars: the owner's mic while listening, the Bot's voice while it speaks. Flat otherwise. */
function Bars({ stage, level, out }: { stage: string; level: { current: number }; out: () => number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const hist = Array<number>(BARS).fill(0)
    let raf = 0
    const tick = () => {
      hist.push(Math.min(1, (stage === 'speaking' ? out() : stage === 'listening' ? level.current : 0) * 8)); hist.shift()
      for (let i = 0; i < BARS; i++) (el.children[i] as HTMLElement).style.transform = `scaleY(${0.14 + (hist[i] ?? 0) * 0.86})`
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [stage, level, out])
  return <div className="talk-bars" ref={ref} aria-hidden="true">{Array.from({ length: BARS }, (_, i) => <i key={i} />)}</div>
}

/** The call card: the Bot's Crewmate, what it is doing, the sentence being spoken, and Mute / End. */
function TalkCard({ agentId, startedAt, level, out, onMute, onEnd }: { agentId: string; startedAt: number; level: { current: number }; out: () => number; onMute(on: boolean): void; onEnd(): void }) {
  const { agents } = useApp()
  const bot = agents.find((a) => a.id === agentId)
  const s = usePanel()
  const stage = callStage(s.phase, s.muted, false)
  const v = CALL_VIEW[stage]
  const [ms, setMs] = useState(() => Date.now() - startedAt)
  useEffect(() => { const t = setInterval(() => setMs(Date.now() - startedAt), 1000); return () => clearInterval(t) }, [startedAt])
  const last = [...s.lines].reverse().find((l) => l.who === 'user')
  return (
    <div className="talk-card g-panel" role="dialog" aria-label={`Talking with ${bot?.name ?? 'your Bot'}`} data-stage={stage}>
      <BotCrewmate agent={bot ?? { id: agentId }} size={48} mood={stage === 'muted' ? 'sleeping' : stage === 'ended' ? 'idle' : stage} label={`${bot?.name ?? 'Bot'}, ${stage}`} />
      <div className="talk-main">
        <div className="talk-title"><b>{v.label}</b><span>{bot?.name ?? t('Bot')} · {callClock(ms)}{s.listen === 'ptt' ? t(' · hold fn to talk') : ''}</span></div>
        {v.bars ? <Bars stage={stage} level={level} out={out} /> : v.dots ? <div className="talk-dots" role="img" aria-label={t('Working it out')}><i /><i /><i /></div> : null}
        <div className="talk-caption" role="status" aria-live="polite">{stage === 'speaking' && s.caption ? s.caption : last?.text ?? ''}</div>
      </div>
      <Button icon="mic" size="sm" aria-pressed={s.muted} onClick={() => onMute(!s.muted)}>{s.muted ? t('Unmute') : t('Mute')}</Button>
      <Button size="sm" variant="danger" onClick={onEnd}>{t('End')}</Button>
    </div>
  )
}

/**
 * Talk mode: a spoken conversation with a Bot. `talk:toggle` (the /talk command, the palette entry, the call card) starts or ends one,
 * "Hey Tabby" starts one with the Bot you are looking at, and in push-to-talk mode fn (or the fallback shortcut) opens the mic.
 * The call never leaves the Bot's own chat: your words are sent as an ordinary message and the reply is read aloud as it streams.
 */
export function TalkHost() {
  const { settings, agents, selected } = useApp()
  const [call, setCall] = useState<{ agentId: string; startedAt: number } | null>(null)
  const callRef = useRef<Call | null>(null)
  const opening = useRef(false)
  const level = useRef(0)
  const held = useRef(false)
  const s = useRef(settings)
  s.current = settings
  const around = useRef({ selected, agents })
  around.current = { selected, agents }
  const out = useCallback(() => callRef.current?.outLevel() ?? 0, [])
  const talk = window.desktop?.talk

  const start = useCallback(async (agentId: string) => {
    if (callRef.current || opening.current) return
    if (!talk) return showToast(t('Talk mode needs the Tabs desktop app'))
    // Push to talk needs the Mac helper: without it the mic would stay shut, and opening it unasked is not ours to do.
    if (s.current.talkListen === 'ptt' && !isMac()) return showToast(t('Push to talk works on a Mac only. Pick Hands-free in Settings > Voice.'), { id: 'talk-ptt' })
    opening.current = true
    try {
      const mock = (window as Win).__voiceMockAudio
      let mic = mock ? 'granted' : await talk.micStatus()
      if (mic === 'not-determined' && (await talk.askMic())) mic = 'granted'
      if (mic !== 'granted') return showToast(t('Tabs cannot use the microphone. Allow it in System Settings > Privacy & Security > Microphone.'), { id: 'talk-mic', action: { label: t('Open settings'), run: () => void talk.openMicSettings() } })
      const info = await voiceInfo().catch(() => null)
      const engine = info ? clipEngine(info) : null
      if (!engine) return showToast(`Talk mode needs speech to text. Set it up in ${SETTINGS_PATHS.voice}`, { id: 'talk-setup' })
      const c = s.current
      const call1 = await openCall(agentId, {
        listen: c.talkListen, silenceMs: c.talkSilenceMs, engine, language: c.voiceLanguage,
        voice: { engine: info?.tts?.engine === 'openai' ? 'openai' : 'local', openaiVoice: info?.tts?.voices.includes('marin') ? 'marin' : (info?.tts?.voices[0] ?? 'alloy'), sayVoice: c.talkVoice, wpm: c.talkWpm },
      }, {
        level, held,
        onPhase: (phase) => patchPanel({ phase }), onCaption: (caption) => patchPanel({ caption }),
        onError: (m) => showToast(m, { id: 'talk-error' }),
        onEnd: () => { void voiceCall(agentId, false).catch(() => {}); callRef.current = null; setCall(null); void window.desktop?.commands?.callActive(false); patchPanel({ active: false, phase: 'listening', muted: false, caption: '', lines: [] }); void talk.setPtt(false) },
      })
      callRef.current = call1
      void voiceCall(agentId, true).catch(() => {})
      void window.desktop?.commands?.callActive(true) // instant commands stand down while a call hears the speech
      held.current = false
      patchPanel({ active: true, agentId, listen: c.talkListen, muted: false, phase: 'listening', caption: '', lines: [] })
      if (c.talkListen === 'ptt') void talk.setPtt(true)
      setCall({ agentId, startedAt: call1.startedAt })
    } catch (e) {
      showToast(/denied|permission|NotAllowed/i.test(errText(e)) ? 'Tabs cannot use the microphone. Allow it in System Settings > Privacy & Security > Microphone.' : "Couldn't start the call", { id: 'talk-start' })
    } finally { opening.current = false }
  }, [talk])
  const end = useCallback((why = 'owner') => { callRef.current?.end(why) }, [])
  const toggle = useCallback((id: string) => { if (callRef.current) end(); else void start(id) }, [start, end])

  useEffect(() => on('talk:toggle', (d) => { if (typeof d === 'string') toggle(d) }), [toggle])
  // fn (or the fallback shortcut) held: the mic is open. The call survives focus loss and switching Bots; only the owner ends it.
  useEffect(() => talk?.onPtt((p) => { held.current = p === 'down' }), [talk])
  useEffect(() => talk?.onWake(() => {
    if (callRef.current) return
    const { selected: sel, agents: all } = around.current
    const bot = sel ?? all.find((a) => a.isMain) ?? all[0]
    if (bot) void start(bot.id)
  }), [talk, start])
  // "Hey Tabby": the listener runs only while the setting is on, and says why when it cannot.
  useEffect(() => {
    if (!talk) return
    const off = talk.onWakeState((w) => { if (w.reason) showToast(w.reason, { id: 'talk-wake' }) })
    void talk.setWake(settings.talkWake)
    return () => { off(); void talk.setWake(false) }
  }, [talk, settings.talkWake])
  // Escape that did not already close something is a hang-up.
  useEffect(() => {
    if (!call) return
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if ((e.target as Element | null)?.closest?.('input,textarea,select,[contenteditable],[role=dialog],[role=menu],[role=listbox]') || document.querySelector('dialog[open],[aria-modal=true],[role=menu]')) return
      end('esc')
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [call, end])
  useEffect(() => () => { callRef.current?.close('unmount') }, [])

  if (!call) return null
  return (
    <>
      <TalkCard agentId={call.agentId} startedAt={call.startedAt} level={level} out={out}
        onMute={(m) => { callRef.current?.mute(m); patchPanel({ muted: m }) }} onEnd={() => end()} />
      <TalkStream agentId={call.agentId} callRef={callRef} />
    </>
  )
}

/** The call's Bot only: its replies become speech and its status says when it is working (the Bot keeps talking even if you view another). */
function TalkStream({ agentId, callRef }: { agentId: string; callRef: { current: Call | null } }) {
  useEvents({
    agentId,
    onMessage: (m) => {
      if (m.channel === 'entry') callRef.current?.feed(m.data)
      else if (m.channel === 'agent' && m.data.id === agentId) callRef.current?.busy(m.data.status !== 'idle')
    },
  }, [agentId])
  return null
}

export const talkActive = (): boolean => getPanel().active
