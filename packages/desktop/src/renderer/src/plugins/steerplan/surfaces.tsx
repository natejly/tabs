import type { FC } from 'react'
import { SteerDock } from '../../components/SteerPlan'

type Props = { agentId?: string; thread?: { entries: import('@boathouse/protocol').Entry[]; sessionId: string; busy: boolean } }
export const panels: Record<string, FC<Props>> = {
  card: ({ agentId, thread }) => (agentId && thread ? <SteerDock agentId={agentId} {...thread} /> : null),
}
