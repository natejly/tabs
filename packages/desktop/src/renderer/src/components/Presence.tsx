import type { AgentStatus } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { showWorking } from '../lib/working'
import { BeanRower } from './BeanRower'

const FADE_MS = 200

/** In-chat presence: a small bare rower at the bottom of the transcript while the Bot isn't idle. */
export function Presence({ agent, pending = false }: { agent: { id: string; name: string; status: AgentStatus }; pending?: boolean }) {
  const { activity, advancedMode } = useApp()
  const busy = agent.status === 'thinking' || agent.status === 'working' || pending
  const detail = advancedMode && busy ? activity[agent.id] : undefined
  const [live, setLive] = useState(busy)
  const [out, setOut] = useState(false)
  useEffect(() => {
    if (busy) { setLive(true); setOut(false); return }
    setOut(true)
    const t = setTimeout(() => setLive(false), FADE_MS)
    return () => clearTimeout(t)
  }, [busy])
  if (showWorking(agent.status, pending, advancedMode)) return <div className="activity-line" role="status">working…</div>
  if (!advancedMode) return null
  if (!live && !busy) return null
  return (
    <div className={`presence${out && !busy ? ' out' : ''}`}>
      <BeanRower agent={agent} status={agent.status} size={64} fx={false} live />
      {detail && <div className="activity-line shimmer" role="status" aria-label={detail}>{detail}</div>}
    </div>
  )
}
