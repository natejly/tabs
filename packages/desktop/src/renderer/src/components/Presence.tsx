import type { AgentStatus } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { presenceLine } from '../lib/visibility'
import { BeanRower } from './BeanRower'
import { WorkingMark } from './WorkingMark'

const FADE_MS = 200

/** In-chat presence while the Bot isn't idle. Normal mode: the working mark and the one-line status. Tweaker: the rower. */
export function Presence({ agent }: { agent: { id: string; name: string; status: AgentStatus } }) {
  const { activity, advancedMode } = useApp()
  const busy = agent.status === 'thinking' || agent.status === 'working'
  const [live, setLive] = useState(busy)
  const [out, setOut] = useState(false)
  useEffect(() => {
    if (busy) { setLive(true); setOut(false); return }
    setOut(true)
    const t = setTimeout(() => setLive(false), FADE_MS)
    return () => clearTimeout(t)
  }, [busy])
  return <PresenceView agent={agent} advancedMode={advancedMode} line={busy ? activity[agent.id] : undefined} live={live} out={out} />
}

export function PresenceView({ agent, advancedMode, line, live, out }: {
  agent: { id: string; name: string; status: AgentStatus }
  advancedMode: boolean
  line?: string
  live: boolean
  out: boolean
}) {
  const busy = agent.status === 'thinking' || agent.status === 'working'
  if (!advancedMode) {
    if (!busy) return null
    const shown = presenceLine(true, line)
    if (!shown) return <WorkingMark />
    return (
      <div className="presence">
        <WorkingMark />
        <div className="activity-line shimmer" role="status">{shown}</div>
      </div>
    )
  }
  if (!live && !busy) return null
  return (
    <div className={`presence${out && !busy ? ' out' : ''}`}>
      <BeanRower agent={agent} status={agent.status} size={64} fx={false} live />
      {line && <div className="activity-line shimmer" role="status" aria-label={line}>{line}</div>}
    </div>
  )
}
