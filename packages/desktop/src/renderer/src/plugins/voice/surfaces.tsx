import type { FC } from 'react'
import { DictationHost } from './DictationHost'

export const panels: Record<string, FC<{ agentId?: string }>> = { host: DictationHost }
