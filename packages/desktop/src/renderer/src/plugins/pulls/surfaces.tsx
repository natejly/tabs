import type { FC } from 'react'
import { PullsLauncher } from './PullsTab'

export const panels: Record<string, FC<{ agentId?: string }>> = { pulls: PullsLauncher }
