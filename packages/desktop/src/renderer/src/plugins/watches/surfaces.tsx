import type { FC } from 'react'
import { BotWatches } from './BotWatches'

export const panels: Record<string, FC<{ agentId?: string }>> = { watches: BotWatches }
