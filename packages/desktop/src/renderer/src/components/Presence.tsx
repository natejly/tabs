import type { AgentStatus } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { motionMs } from '../lib/motion'
import { BotCrewmate } from './crewmate/BotCrewmate'
import { useStatusClock } from './TypingIndicator'

/** In-chat presence while the Bot isn't idle: the character and its status line. */
export function Presence({ agent, turnStart, entryAt, generic }: { /** Tool calls are hidden: the line says "Thinking" instead of naming the tool. */ generic?: boolean; agent: { id: string; name: string; status: AgentStatus; watching?: string }; turnStart?: number; entryAt?: number }) {
  const { activity } = useApp()
  const clock = useStatusClock(agent.id, turnStart, entryAt)
  const busy = agent.status === 'thinking' || agent.status === 'working'
  const [live, setLive] = useState(busy)
  const [out, setOut] = useState(false)
  useEffect(() => {
    if (busy) { setLive(true); setOut(false); return }
    setOut(true)
    const t = setTimeout(() => setLive(false), motionMs('--dur-1', 140)) // the .presence opacity transition
    return () => clearTimeout(t)
  }, [busy])
  if (!live && !busy) return null
  // Dev mode has no activity line, so the bean sat wordless: the same clock and offline text show here once there is something to say.
  const watching = busy && !clock.replace ? agent.watching : undefined // only waiting on outside work: a calm line, no shimmer (the eyes do the watching)
  const line = busy ? clock.replace ?? watching ?? (generic ? 'Thinking' : activity[agent.id]) ?? (clock.suffix ? 'Working' : undefined) : undefined
  return (
    <div className={`presence${out && !busy ? ' out' : ''}`}>
      <BotCrewmate agent={agent} size={64} dots={false} />{/* no dots over it: the status line already says it is thinking */}
      {/* The live region stays mounted (a remounted one is not announced); the keyed line rolls in on each new label, like StatusIndicator. */}
      {line && <div className="status-wrap" role="status" aria-label={clock.spoken && !clock.replace ? `${line}. ${clock.spoken}` : line}><div key={line} className={`activity-line${clock.replace ? ' status-offline' : watching ? ' status-calm' : ' shimmer status-flip'}`}>{line}{!clock.replace && clock.suffix && <span aria-hidden="true">{clock.suffix}</span>}</div></div>}
    </div>
  )
}
