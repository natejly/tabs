import { mateFor, type AgentStatus, type AvatarSpec } from '@tabs/protocol'
import { useContext } from 'react'
import { hoverMood, Noticed } from './noticed'
import { Crewmate } from './Crewmate'
import { APP_MOOD, seedFromId, TALK_MOODS, type Mood } from './geometry'

type Who = { id?: string; name?: string; status?: AgentStatus; /** Agent.watching: the turn only waits on outside work. */ watching?: string; isMain?: boolean; avatar?: AvatarSpec }
/** AgentStatus to engine mood (the status-driven callers: Avatar, chips, lists). */
const STATUS_MOOD: Record<AgentStatus, Mood> = { idle: 'idle', thinking: 'thinking', working: 'working', waiting: 'waiting' }

/** A Bot as a Crewmate: shape and color from its avatar (or derived from its id), the main Bot as the lavender squircle, the photo clipped into the body. `mood` is the app's AvatarMood (plugins/avatar/mood.ts); without it the Bot's status picks one. */
export function BotCrewmate({ agent, mood, size = 28, label, still, track, nudge, dots }: { agent: Who; mood?: string; size?: number; label?: string; still?: boolean; track?: boolean; nudge?: boolean; dots?: boolean }) {
  const c = mateFor(agent.id, agent.avatar, agent.isMain)
  const m = mood ? (APP_MOOD[mood] ?? 'idle') : agent.watching && (agent.status === 'working' || agent.status === 'thinking') ? 'watching' : STATUS_MOOD[agent.status ?? 'idle'] ?? 'idle'
  const hovered = useContext(Noticed), shown = hoverMood(m, hovered)
  return <Crewmate shape={c.shape} color={c.color} mood={shown} size={size} seed={seedFromId(agent.id)} talk={!!mood && TALK_MOODS.has(mood)} photo={agent.avatar?.photo} label={label ?? `${agent.name ?? 'Bot'}, ${m}`} still={still} track={track ?? (hovered || undefined)} nudge={nudge} dots={dots} />
}
