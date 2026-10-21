import type { AgentStatus, Entry } from '@grokbot/protocol'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '../context'
import { CALLS } from '../lib/bean'
import { agentStatusLabel, runningStep } from '../lib/groupEntries'
import { RowerLane, type LaneState } from './RowerLane'

const DONE_MS = 2400
const FADE_MS = 200

/** In-chat presence: a rowing lane (or just a status line with avatars off) at the bottom of the transcript while the Bot isn't idle. */
export function Presence({ agent, entries }: { agent: { id: string; name: string; status: AgentStatus }; entries: Entry[] }) {
  const { showAvatars } = useApp()
  const busy = agent.status !== 'idle'
  const [live, setLive] = useState(busy)
  const moving = useRef<'working' | 'thinking' | null>(null)
  useEffect(() => {
    if (busy) { setLive(true); return }
    const t = setTimeout(() => { setLive(false); moving.current = null }, showAvatars ? DONE_MS : FADE_MS)
    return () => clearTimeout(t)
  }, [busy, showAvatars])
  if (!live && !busy) return null

  const lane: LaneState = agent.status === 'idle' ? 'done' : agent.status
  if (lane === 'working' || lane === 'thinking') moving.current = lane
  const approval = lane === 'waiting' ? [...entries].reverse().find((e) => e.body.kind === 'approval' && e.body.status === 'pending') : undefined
  const step = lane === 'done' ? 'Done' : lane === 'waiting' ? 'Needs your OK' : runningStep(entries, agent.name)?.replace(/…$/, '') ?? agentStatusLabel(lane)
  const call = lane === 'done' ? CALLS.idle : CALLS[lane]
  const goto = approval ? () => document.getElementById(`entry-${approval.entryId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }) : undefined
  const text = <span className="presence-text truncate">{agent.name} · {step}</span>
  return (
    <div className={`presence${showAvatars ? '' : busy ? '' : ' out'}`} role="status" aria-live="polite">
      {showAvatars && <RowerLane agent={agent} lane={lane} park={moving.current} />}
      <div className={`lane-cap${lane === 'waiting' ? ' w' : ''}`}>
        {showAvatars ? <b>{call}</b> : <><span className={`dot ${lane === 'done' ? 'idle' : lane}`} aria-hidden="true" /><b>{call}</b></>}
        {goto ? <button type="button" className="presence-link" onClick={goto}>{text}</button> : text}
      </div>
    </div>
  )
}
