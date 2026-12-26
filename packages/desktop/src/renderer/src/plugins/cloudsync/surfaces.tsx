import type { FC } from 'react'
import { OtherSessions } from './OtherSessions'

export const panels: Record<string, FC<{ agentId?: string }>> = { others: OtherSessions }
