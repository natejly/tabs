import type { FC } from 'react'
import { DictationHost } from './DictationHost'
import { TalkHost } from './TalkHost'

export const panels: Record<string, FC<{ agentId?: string }>> = { host: DictationHost, talk: TalkHost }
