import type { FC } from 'react'
import { RailAva } from './AvatarPresence'

export const panels: Record<string, FC<{ agentId?: string }>> = {
  rail: ({ agentId }) => (agentId ? <RailAva agentId={agentId} /> : null),
}
