import type { AgentStatus, Entry } from '@grokbot/protocol'
import { useEffect, useState } from 'react'
import { useApp } from '../context'
import { CALLS } from '../lib/bean'
import { agentStatusLabel, runningStep } from '../lib/groupEntries'
import { BeanRower } from './BeanRower'

const HOLD_MS = 1200 // idle (Easy oar) pose before the fade
const FADE_MS = 200

/** In-chat presence: the front-view rower scene (or just a status line with avatars off) at the bottom of the transcript while the Bot isn't idle. */
export function Presence({ agent, entries }: { agent: { id: string; name: string; status: AgentStatus }; entries: Entry[] }) {
  const { showAvatars } = useApp()
  const busy = agent.status !== 'idle'
  const [live, setLive] = useState(busy)
  const [out, setOut] = useState(false)
  useEffect(() => {
    if (busy) { setLive(true); setOut(false); return }
    const hold = showAvatars ? HOLD_MS : 0
    const a = setTimeout(() => setOut(true), hold)
    const b = setTimeout(() => setLive(false), hold + FADE_MS)
    return () => { clearTimeout(a); clearTimeout(b) }
  }, [busy, showAvatars])
  if (!live && !busy) return null

  const st = agent.status
  const approval = st === 'waiting' ? [...entries].reverse().find((e) => e.body.kind === 'approval' && e.body.status === 'pending') : undefined
  const step = st === 'idle' ? 'Done' : st === 'waiting' ? 'Needs your OK' : runningStep(entries, agent.name)?.replace(/…$/, '') ?? agentStatusLabel(st)
  const goto = approval ? () => document.getElementById(`entry-${approval.entryId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }) : undefined
  const text = <span className="presence-text truncate">{agent.name} · {step}</span>
  return (
    <div className={`presence${out && !busy ? ' out' : ''}`} role="status" aria-live="polite">
      {showAvatars && <BeanRower agent={agent} status={st} size={160} mode="scene" />}
      <div className={`presence-cap${st === 'waiting' ? ' w' : ''}`}>
        {showAvatars ? <b>{CALLS[st]}</b> : <><span className={`dot ${st}`} aria-hidden="true" /><b>{CALLS[st]}</b></>}
        {goto ? <button type="button" className="presence-link" onClick={goto}>{text}</button> : text}
      </div>
    </div>
  )
}
