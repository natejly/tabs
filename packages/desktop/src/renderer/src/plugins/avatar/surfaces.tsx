import type { FC } from 'react'
import { MiniAva, RailAva } from './AvatarPresence'

export const panels: Record<string, FC<{ agentId?: string; mood?: 'thinking' | 'working' }>> = {
  rail: ({ agentId }) => (agentId ? <RailAva agentId={agentId} /> : null),
  mini: ({ agentId, mood }) => (agentId ? <MiniAva agentId={agentId} mood={mood} /> : null),
}

