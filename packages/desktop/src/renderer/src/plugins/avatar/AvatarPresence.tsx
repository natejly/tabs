import { useApp } from '../../context'
import { Avatar } from '../../ui'
import { Ava } from './Ava'
import { chatMood } from './mood'
import { useAvatarPref } from './prefs'

/** Sidebar avatar (slot rail-avatar): the 3D Bot wearing the chat's state. Only a working chat animates (see .ava-rail). Off: the flat avatar. */
export function RailAva({ agentId }: { agentId: string }) {
  const { agents, failedChats } = useApp()
  const agent = agents.find((a) => a.id === agentId)
  const on = useAvatarPref()
  if (!agent) return null
  if (!on) return <Avatar agent={agent} size={38} />
  // A new chat gets a new session id, which drops the error.
  return <span className="ava-rail"><Ava agent={agent} mood={chatMood(agent.status, failedChats[agent.id]?.sessionId === agent.currentSessionId)} /></span>
}

/** The small Bot in the chat's status row (slot chat-status). Reacts to the pointer like any Ava; the status line beside it is what screen readers get. */
export function MiniAva({ agentId }: { agentId: string }) {
  const agent = useApp().agents.find((a) => a.id === agentId)
  return useAvatarPref() && agent ? <span className="ava-mini" aria-hidden="true"><Ava agent={agent} mood={agent.status === 'working' ? 'working' : 'thinking'} /></span> : null
}
