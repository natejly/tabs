import type { AgentStatus } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { BeanRower } from './BeanRower'

const FADE_MS = 200

/** In-chat presence: a small bare rower (three pulsing dots with avatars off) at the bottom of the transcript while the Bot isn't idle. */
export function Presence({ agent }: { agent: { id: string; name: string; status: AgentStatus } }) {
  const { showAvatars } = useApp()
  const busy = agent.status !== 'idle'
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
      {showAvatars
        ? <BeanRower agent={agent} status={agent.status} size={64} mode="scene" fx={false} live />
        : <div className="presence-dots" role="img" aria-label={`${agent.name} is working`}><i /><i /><i /></div>}
    </div>
  )
}
