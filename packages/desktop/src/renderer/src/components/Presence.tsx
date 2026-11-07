import type { AgentStatus } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { useApp } from '../context'
import { BeanRower } from './BeanRower'
import { useStatusClock } from './TypingIndicator'

const FADE_MS = 200

/** In-chat presence while the Bot isn't idle (devMode only). */
export function Presence({ agent, stop, turnStart, entryAt }: { agent: { id: string; name: string; status: AgentStatus }; stop?: ReactNode; turnStart?: number; entryAt?: number }) {
  const { activity } = useApp()
  const clock = useStatusClock(agent.id, turnStart, entryAt)
  const busy = agent.status === 'thinking' || agent.status === 'working'
  const [live, setLive] = useState(busy)
  const [out, setOut] = useState(false)
  useEffect(() => {
    if (busy) { setLive(true); setOut(false); return }
    setOut(true)
    const t = setTimeout(() => setLive(false), FADE_MS)
    return () => clearTimeout(t)
  }, [busy])
  if (!live && !busy) return null
  // Dev mode has no activity line, so the bean sat wordless: the same clock and offline text show here once there is something to say.
  const line = busy ? clock.replace ?? activity[agent.id] ?? (clock.suffix ? 'Working' : undefined) : undefined
  return (
    <div className={`presence${out && !busy ? ' out' : ''}`}>
      <BeanRower agent={agent} status={agent.status} size={64} fx={false} live />
      {line && <div className={`activity-line${clock.replace ? ' status-offline' : ' shimmer'}`} role="status" aria-label={clock.spoken && !clock.replace ? `${line}. ${clock.spoken}` : line}>{line}{!clock.replace && clock.suffix && <span aria-hidden="true">{clock.suffix}</span>}</div>}
      {stop}
    </div>
  )
}
