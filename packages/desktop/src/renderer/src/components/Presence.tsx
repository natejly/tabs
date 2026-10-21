import type { AgentStatus } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { BeanRower } from './BeanRower'

const FADE_MS = 200

/** In-chat presence: a small bare rower at the bottom of the transcript while the Bot isn't idle. */
export function Presence({ agent }: { agent: { id: string; name: string; status: AgentStatus } }) {
  const { activity, advancedMode } = useApp()
  const busy = agent.status !== 'idle'
  // Simple chat only: Tweaker mode shows the real thinking text and tool cards instead.
  const line = !advancedMode && busy ? activity[agent.id] ?? 'Thinking…' : undefined
  const [live, setLive] = useState(busy)
  const [out, setOut] = useState(false)
  useEffect(() => {
    if (busy) { setLive(true); setOut(false); return }
    setOut(true)
    const t = setTimeout(() => setLive(false), FADE_MS)
    return () => clearTimeout(t)
  }, [busy])
  if (!live && !busy) return null
  return (
    <div className={`presence${out && !busy ? ' out' : ''}`}>
      <BeanRower agent={agent} status={agent.status} size={64} fx={false} live />
      {line && <div className="activity-line shimmer" role="status" aria-label={line}>{line}</div>}
    </div>
  )
}
