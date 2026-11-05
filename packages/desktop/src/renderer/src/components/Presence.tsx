import type { AgentStatus } from '@boathouse/protocol'
import { useEffect, useState, type ReactNode } from 'react'
import { useApp } from '../context'
import { BeanRower } from './BeanRower'

const FADE_MS = 200

/** In-chat presence while the Bot isn't idle (devMode only). */
export function Presence({ agent, stop }: { agent: { id: string; name: string; status: AgentStatus }; stop?: ReactNode }) {
  const { activity } = useApp()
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
  const line = busy ? activity[agent.id] : undefined
  return (
    <div className={`presence${out && !busy ? ' out' : ''}`}>
      <BeanRower agent={agent} status={agent.status} size={64} fx={false} live />
      {line && <div className="activity-line shimmer" role="status" aria-label={line}>{line}</div>}
      {stop}
    </div>
  )
}
