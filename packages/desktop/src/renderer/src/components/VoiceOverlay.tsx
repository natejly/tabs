import type { VoiceOverlayState } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { Icon } from './icons'
import { BoathouseMark } from '../ui'
import { useVoiceThread, VoiceThreadButton } from './VoicePanel'

const ow = () => window.desktop.voice.overlayWindow!

/** `#/voice` window: the live call. The main window holds the microphone. */
export function VoiceOverlay() {
  const [s, setS] = useState<VoiceOverlayState | null>(null)
  useEffect(() => {
    const dark = window.matchMedia('(prefers-color-scheme: dark)')
    const theme = () => { document.documentElement.dataset.theme = dark.matches ? 'dark' : 'light' }
    theme()
    dark.addEventListener('change', theme)
    document.body.style.background = 'transparent'
    const off = ow().onState(setS)
    return () => { dark.removeEventListener('change', theme); off() }
  }, [])
  const [thread, toggleThread] = useVoiceThread()
  if (!s?.active) return null
  const mark = s.phase === 'speaking' ? 'working' : s.phase === 'thinking' ? 'thinking' : 'idle'
  return (
    <div className="vover" role="dialog" aria-label="Voice">
      <div className="vover-top">
        <BoathouseMark size={36} status={mark} />
        <span className="vover-mode">{s.listen === 'ptt' ? 'Push to talk' : 'Always listening'}</span>
        <div className="vover-actions">
          <button type="button" className="btn ghost icon" aria-label="Settings" onClick={() => void ow().command('settings')}><Icon name="settings" size={18} /></button>
          <VoiceThreadButton open={thread} onToggle={toggleThread} />
          <button type="button" className="btn ghost icon" aria-label="Chat" onClick={() => void ow().command('chat')}><Icon name="chat" size={18} /></button>
          <button type="button" className={`btn ghost icon${s.muted ? ' on' : ''}`} aria-label={s.muted ? 'Unmute' : 'Mute'} aria-pressed={s.muted} onClick={() => void ow().command('mute')}><Icon name="mic" size={18} /></button>
          <button type="button" className="btn icon end-call" aria-label="End call" onClick={() => void ow().command('end')}><Icon name="x" size={18} /></button>
        </div>
      </div>
      {thread && <div className="vover-log" aria-live="polite">
        {s.lines.map((l) => l.who === 'status'
          ? <p key={l.id} className="vover-status hint">{l.text}</p>
          : <div key={l.id} className={l.who === 'user' ? 'vover-user' : 'vover-bot'}><span className={l.who === 'user' ? 'bubble user' : 'bubble'}>{l.text}</span></div>)}
      </div>}
    </div>
  )
}
