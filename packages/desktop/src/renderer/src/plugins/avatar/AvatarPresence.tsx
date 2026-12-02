import { useRef } from 'react'
import { useMomentMood } from '../../lib/moments'
import { useApp } from '../../context'
import { RAIL_AV } from '../../lib/railBots'
import { BotCrewmate } from '../../components/crewmate/BotCrewmate'
import { moodLabel } from './mood'
import { chatMood, rowMood } from './mood'
import { useAvatarPref } from './prefs'
import { prefersReducedMotion } from '../../lib/avatarAnim'

/** Bounce signal for a sidebar Bot: 0 until the first event, then alternates 1/2 so CSS restarts the animation. Fires when the chat gets selected, a message lands while you are elsewhere, or a run finishes while you are elsewhere. */
function useBounce(active: boolean, unseen: boolean, busy: boolean): number {
  const prev = useRef({ active, unseen, busy }), n = useRef(0)
  const p = prev.current
  if ((active && !p.active) || (unseen && !p.unseen) || (!busy && p.busy && !active)) n.current = n.current === 1 ? 2 : 1
  prev.current = { active, unseen, busy }
  return n.current
}

/** Sidebar avatar (slot rail-avatar): the chat's Crewmate wearing its state. Off: one still frame. */
export function RailAva({ agentId }: { agentId: string }) {
  const { agents, failedChats, unread, view, selectedId } = useApp()
  const agent = agents.find((a) => a.id === agentId)
  const on = useAvatarPref()
  const active = view === 'chat' && selectedId === agentId
  const busy = agent?.status === 'working' || agent?.status === 'thinking'
  const pulse = useMomentMood(agentId)
  const bounce = useBounce(active, !active && (unread.has(agentId) || !!agent?.markedUnread), busy)
  if (!agent) return null
  if (!on) return <BotCrewmate agent={agent} size={RAIL_AV} still />
  // A new chat gets a new session id, which drops the error. Thinking keeps its own mood (slow sway); chatMood folds it into working.
  const m = chatMood(agent.status, failedChats[agent.id]?.sessionId === agent.currentSessionId, agent.watching)
  const mood = pulse ?? (m === 'working' && agent.status === 'thinking' ? 'thinking' : m)
  return <span className="ava-rail" data-bounce={bounce || undefined}><BotCrewmate agent={agent} size={RAIL_AV} mood={mood} nudge={!active && (mood === 'approval' || mood === 'error')} label={moodLabel(agent.name, mood)} /></span>
}

export const MINI_AV = 28
/** The small Bot in the chat's status row (slot chat-status). Its eyes follow the pointer; the status line beside it is what screen readers get. */
export function MiniAva({ agentId, mood }: { agentId: string; mood?: 'thinking' | 'working' }) {
  const agent = useApp().agents.find((a) => a.id === agentId)
  return useAvatarPref() && agent ? <span className="ava-mini" aria-hidden="true"><BotCrewmate agent={agent} size={MINI_AV} mood={mood ?? rowMood(agent.status, false)} dots still={prefersReducedMotion()} /></span> : null
}
