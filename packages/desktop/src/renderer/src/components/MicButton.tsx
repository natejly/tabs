import { useEffect, useState } from 'react'
import { isMock } from '../lib/mock'
import { useDictation } from '../lib/useDictation'
import { Spinner, Tip } from '../ui'
import { Icon } from './icons'

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/** Mic control: tap to toggle or hold to talk. The transcript goes to `onText`; it is never sent for the owner. */
export function MicButton({ onText, onNotice, resetKey, disabled }: { onText(t: string): void; onNotice(m: string): void; resetKey?: string; disabled?: boolean }) {
  const d = useDictation({ onText, onNotice, resetKey })
  const [force, setForce] = useState(false) // #mock only: the screenshot hook shows the recording look without a real mic
  useEffect(() => {
    if (!isMock()) return
    const h = (e: Event) => setForce((e as CustomEvent).detail?.kind === 'mic')
    window.addEventListener('mock-voice', h)
    return () => window.removeEventListener('mock-voice', h)
  }, [])
  const rec = d.state === 'recording' || force
  const label = rec ? 'Stop recording' : d.state === 'transcribing' ? 'Transcribing' : 'Dictate'
  return (
    <span className="mic">
      {d.hint && (
        <span className="mic-hint hint" role="status">
          {d.hint.text}
          {d.hint.action === 'open-settings' && <button type="button" className="btn sm" onClick={d.openSettings}>Open System Settings</button>}
        </span>
      )}
      <Tip label={d.tip ?? (rec ? 'Esc to cancel' : 'Dictate (hold or tap)')} side="top">
        <button
          type="button" className={`btn ghost icon mic-btn${rec ? ' rec' : ''}`} aria-label={label} aria-pressed={rec}
          aria-disabled={!d.usable || undefined} disabled={disabled || d.state === 'transcribing'}
          onPointerDown={(e) => { if (e.button === 0) void d.down() }} onPointerUp={d.up}
          onClick={(e) => { if (e.detail === 0) d.toggle() }}
        >
          {d.state === 'transcribing' ? <Spinner label="Transcribing" /> : rec ? <span className="rec-dot" aria-hidden="true" /> : <Icon name="mic" />}
        </button>
      </Tip>
      {rec && (
        <span className="mic-live" aria-live="off">
          <span className="mic-level" aria-hidden="true"><i style={{ width: `${Math.round((force ? 0.6 : d.level) * 100)}%` }} /></span>
          <span className="tnum hint">{clock(force ? 7000 : d.elapsed)}</span>
          <span className="hint">Esc cancels</span>
        </span>
      )}
    </span>
  )
}
