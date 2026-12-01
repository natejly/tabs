import type { AgentStatus } from '@boathouse/protocol'
import type { AvatarMood } from '../../lib/avatarAnim'

export type { AvatarMood }
export const MOODS: AvatarMood[] = ['idle', 'listening', 'thinking', 'speaking', 'working', 'error', 'celebrating', 'surprised', 'sad', 'sleeping', 'approval', 'watching']

/** The sidebar avatar's mood for a chat. Busy statuses beat a failure; a pending approval beats idle. */
export const chatMood = (status: AgentStatus, failed: boolean, watching?: string): AvatarMood =>
  status === 'thinking' || status === 'working' ? (watching ? 'watching' : 'working') : status === 'waiting' ? 'approval' : failed ? 'error' : 'idle'

const LABEL: Record<AvatarMood, string> = { idle: 'ready', listening: 'listening', thinking: 'thinking', speaking: 'speaking', working: 'working', error: 'hit an error', celebrating: 'finished the task', surprised: 'surprised by your message', sad: 'a step was declined or failed', sleeping: 'asleep', approval: 'waiting for your approval', watching: 'watching a task' }
export const moodLabel = (name: string, m: AvatarMood): string => `${name}: ${LABEL[m]}`
/** Closest AgentStatus, for the photo ring and the face fallbacks. */
export const moodStatus = (m: AvatarMood): AgentStatus => (m === 'approval' ? 'waiting' : m === 'thinking' ? 'thinking' : m === 'working' ? 'working' : 'idle')

/** The status row's mood: composing (typing row) or no tool step is thinking; a tool step (an activity phrase, or a working status) is working. */
export const rowMood = (status: AgentStatus, typing: boolean, activity?: string): 'thinking' | 'working' =>
  typing ? 'thinking' : activity?.trim() || status === 'working' ? 'working' : 'thinking'
