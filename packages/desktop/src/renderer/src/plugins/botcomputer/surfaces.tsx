import type { FC } from 'react'
import { BotComputer, BotWaiting } from './BotComputer'

export const panels: Record<string, FC<{ agentId?: string }>> = { computer: BotComputer, waiting: BotWaiting }
