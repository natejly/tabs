import type { NotchDisplay, NotchPrefs, NotchState } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { voiceTurn } from '../api'
import { useApp } from '../context'
import { bars, oneLine } from '../lib/notch'
import { recorder } from '../lib/meetings/recorder'
import { getPanel, usePanel } from '../lib/talk/panel'
import { Field, Switch } from '../ui'
import { useTalk } from './TalkProvider'

/** Pushes call and meeting state to the helper and runs its commands. Renders nothing, so the voice widget stays put. */
export function NotchHost() {
  const talk = useTalk()
  const panel = usePanel()
  const { selected } = useApp()
  const talkRef = useRef(talk)
  talkRef.current = talk
  const agent = useRef<string | null>(null)
  agent.current = talk.agentId ?? panel.agentId ?? selected?.id ?? null
  const ring = useRef<number[]>([0, 0, 0, 0, 0])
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
        void voiceTurn(id, c.text, () => {}).then((r) => say(r.said || 'No reply')).catch((e) => say(e instanceof Error ? e.message : 'Could not send'))
      }
    })
    return () => { off?.() }
  }, [])

  useEffect(() => {
    const id = setInterval(() => {
      const t = talkRef.current
      const p = getPanel()
      const active = t.active || p.active
      ring.current = active ? [...ring.current.slice(1), Math.min(1, Math.max(0, t.level.current || 0))] : [0, 0, 0, 0, 0]
      const rec = recorder.getSnapshot()
      const recording = rec.phase === 'recording' || rec.phase === 'starting'
      const transcribing = rec.phase === 'recording' || rec.phase === 'processing'
      const state: NotchState = {
        voice: { active, muted: t.active ? t.muted : p.muted, level: bars(ring.current) },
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
      <div className="field">
        <div className="row gap-3">
          <div className="grow stack">
            <span className="item-title">Notch</span>
            <span className="hint desc">Pill in the menu bar during a call or a meeting</span>
          </div>
          <Switch checked={s.on} label="Notch" onChange={(v) => save({ on: v })} />
        </div>
      </div>
      <div className="field">
        <div className="row gap-3">
          <span className="grow item-title">Hide in full screen</span>
          <Switch checked={s.hideFullscreen} label="Hide in full screen" onChange={(v) => save({ hideFullscreen: v })} />
        </div>
      </div>
      <div className="field">
        <div className="row gap-3">
          <span className="grow item-title">Show on displays without a notch</span>
          <Switch checked={s.fallback} label="Show on displays without a notch" onChange={(v) => save({ fallback: v })} />
        </div>
      </div>
      <Field label="Display">
        {(id) => (
          <select id={id} aria-label="Display" value={s.display} onChange={(e) => save({ display: e.target.value })}>
            <option value="">Automatic</option>
            {displays.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            {s.display && !known && <option value={s.display}>Unknown</option>}
          </select>
        )}
      </Field>
    </>
  )
}
