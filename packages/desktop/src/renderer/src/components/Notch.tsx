import { MATE_COLORS, mateFor, type NotchDisplay, type NotchPrefs, type NotchState, type NotchVoice } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { voiceTurn, errText } from '../api'
import { useApp } from '../context'
import { endedVoice, oneLine, voiceFrom } from '../lib/notch'
import { recorder } from '../plugins/meetings/lib/recorder'
import { getPanel, usePanel } from '../lib/talk/panel'
import { Switch } from '../ui'
import { SettingRow } from '../pages/settingRow'
import { useTalk } from './TalkProvider'

/** Pushes call and meeting state to the helper and runs its commands. Renders nothing, so the voice widget stays put. */
export function NotchHost() {
  const talk = useTalk()
  const panel = usePanel()
  const { selected, agents } = useApp()
  const agentsRef = useRef(agents)
  agentsRef.current = agents
  const lastCall = useRef<NotchVoice | null>(null) // the call just ended, held so the notch can say so before it shrinks
  const endUntil = useRef(0)
  const began = useRef(0)
  const talkRef = useRef(talk)
  talkRef.current = talk
  const agent = useRef<string | null>(null)
  agent.current = talk.agentId ?? panel.agentId ?? selected?.id ?? null
  const ptt = useRef(false)
  const wake = useRef(false)
  const last = useRef('')

  useEffect(() => {
    const off = window.desktop.notch?.onCommand((c) => {
      // openQuickChat is the helper's own field. The voice thread in the widget stays closed.
      if (c.op === 'mute') talkRef.current.mute(!talkRef.current.muted)
      if (c.op === 'end') talkRef.current.end('owner')
      if (c.op === 'stop') void recorder.stop()
      if (c.op === 'open') { const id = agent.current; if (id) void window.desktop.voice.quickEntry.openMain(id) }
      if (c.op === 'submit') {
        const id = agent.current
        const say = (s: string) => { const line = oneLine(s); if (line) void window.desktop.notch?.reply(line) }
        if (!id) { say('Pick a Bot first.'); return }
        void voiceTurn(id, c.text, () => {}).then((r) => say(r.said || 'No reply')).catch((e) => say(errText(e)))
      }
    })
    return () => { off?.() }
  }, [])

  useEffect(() => {
    const v = window.desktop.voice
    const offs = [v?.onPtt?.((p) => { ptt.current = p === 'down' }), v?.onWakeState?.((s) => { wake.current = s.armed })]
    return () => { for (const o of offs) o?.() }
  }, [])

  /** The voice section, with the talking Bot, phase and caption while a call is up, and "Call ended" for a moment after it. */
  const callVoice = (t: typeof talk, p: ReturnType<typeof getPanel>, active: boolean): NotchVoice => {
    const who = agentsRef.current.find((a) => a.id === (t.agentId ?? p.agentId))
    if (active && !began.current) began.current = t.startedAt || Date.now()
    if (!active) began.current = 0
    const mate = who ? mateFor(who.id, who.avatar, who.isMain) : null
    const bot = active && who && mate ? { name: who.name, shape: mate.shape, color: MATE_COLORS[mate.color], startedAt: began.current } : undefined
    const v = voiceFrom(active, t.active ? t.muted : p.muted, t.level.current, p, ptt.current, wake.current, bot)
    if (bot) { lastCall.current = v; endUntil.current = 0; return v }
    if (!active && lastCall.current && v.mode === 'off') {
      if (!endUntil.current) endUntil.current = Date.now() + 2200
      if (Date.now() < endUntil.current) return endedVoice(lastCall.current)
      lastCall.current = null; endUntil.current = 0
    }
    return v
  }

  useEffect(() => {
    const id = setInterval(() => {
      const t = talkRef.current
      const p = getPanel()
      const active = t.active || p.active
      const rec = recorder.getSnapshot()
      const recording = rec.phase === 'recording' || rec.phase === 'starting'
      const transcribing = rec.phase === 'recording' || rec.phase === 'processing'
      const state: NotchState = {
        voice: callVoice(t, p, active),
        meeting: { recording, transcribing, startedAt: recording || transcribing ? (rec.localStart || null) : null },
      }
      const line = JSON.stringify(state)
      if (line === last.current) return
      last.current = line
      void window.desktop.notch?.state(state)
    }, 100)
    return () => clearInterval(id)
  }, [])
  return null
}

/** General settings for the pill. The voice widget is a separate surface and is not changed here. */
export function NotchSettings() {
  const [s, setS] = useState<NotchPrefs | null>(null)
  const [displays, setDisplays] = useState<NotchDisplay[]>([])
  useEffect(() => {
    const n = window.desktop.notch
    if (!n) return
    n.getSettings().then(setS).catch(() => {})
    n.displays().then(setDisplays).catch(() => {})
  }, [])
  if (!s) return null
  const save = (patch: Partial<NotchPrefs>) => { void window.desktop.notch?.setSettings(patch).then(setS) }
  const known = displays.some((d) => d.id === s.display)
  return (
    <>
      <SettingRow setting="voice.notch" label="Show Bots in the notch" desc="A small status strip at the top of your screen.">
        <Switch checked={s.on} label="Show Bots in the notch" onChange={(v) => save({ on: v })} />
      </SettingRow>
      <SettingRow setting="voice.notch-fullscreen" label="Hide in full screen" desc="Hides it while an app is full screen.">
        <Switch checked={s.hideFullscreen} label="Hide in full screen" onChange={(v) => save({ hideFullscreen: v })} />
      </SettingRow>
      <SettingRow setting="voice.notch-other" label="Other displays" desc="Also show it on screens without a notch.">
        <Switch checked={s.fallback} label="Show on displays without a notch" onChange={(v) => save({ fallback: v })} />
      </SettingRow>
      <SettingRow setting="voice.notch-display" label="Display" desc="Which screen shows it.">
        {(id) => (
          <select id={id} aria-label="Display" value={s.display} onChange={(e) => save({ display: e.target.value })}>
            <option value="">Automatic</option>
            {displays.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            {s.display && !known && <option value={s.display}>Unknown</option>}
          </select>
        )}
      </SettingRow>
    </>
  )
}
