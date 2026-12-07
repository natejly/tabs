import type { FC } from 'react'
import { BotComputer } from './BotComputer'

export const panels: Record<string, FC<{ agentId?: string }>> = { computer: BotComputer }
