import type { NotchPrefs, NotchState } from '@boathouse/protocol'
import { useEffect, useRef, useState } from 'react'
import { api, errText } from '../api'
import { useApp } from '../context'
import { oneLine } from '../lib/notch'
import { recorder } from '../plugins/meetings/lib/recorder'
import { Switch } from '../ui'
import { SettingRow } from '../pages/settingRow'

/** Pushes meeting state to the helper and runs its commands. Renders nothing. The wire still carries a `voice` section the native helper requires: it is always off. */
export function NotchHost() {
  const { selected } = useApp()
  const agent = useRef<string | null>(null)
  agent.current = selected?.id ?? null
  const last = useRef('')

  useEffect(() => {
    const off = window.desktop.notch?.onCommand((c) => {
      if (c.op === 'stop') void recorder.stop()
      if (c.op === 'open') { const id = agent.current; if (id) void window.desktop.shortcuts.quickEntry.openMain(id) }
      if (c.op === 'submit') {
        const id = agent.current
        const say = (s: string) => { const line = oneLine(s); if (line) void window.desktop.notch?.reply(line) }
        if (!id) { say('Pick a Bot first.'); return }
        void api.sendPrompt(id, c.text).then(() => say('Sent. The reply is in the chat.')).catch((e) => say(errText(e)))
      }
    })
    return () => { off?.() }
  }, [])

  useEffect(() => {
    const id = setInterval(() => {
      const rec = recorder.getSnapshot()
      const recording = rec.phase === 'recording' || rec.phase === 'starting'
      const transcribing = rec.phase === 'recording' || rec.phase === 'processing'
      const state: NotchState = {
        voice: { mode: 'off' },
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

/** General settings for the pill. */
export function NotchSettings() {
  const [s, setS] = useState<NotchPrefs | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    const n = window.desktop.notch
    if (!n) return
    n.getSettings().then(setS).catch(() => {})
  }, [])
  if (!s) return null
  const save = (patch: Partial<NotchPrefs>) => { setErr(null); void window.desktop.notch?.setSettings(patch).then(setS).catch((e) => setErr(errText(e))) } // the switch shows the stored value, so a failed save leaves it where it was
  return (
    <>
      <SettingRow setting="general.notch" label="Show Bots in the menu bar" desc="A small pill at the top of your screen shows who is working and who needs you.">
        <><Switch checked={s.on} label="Show Bots in the menu bar" onChange={(v) => save({ on: v })} />{err && <span className="error-text" role="alert">{err}</span>}</>
      </SettingRow>
    </>
  )
}
