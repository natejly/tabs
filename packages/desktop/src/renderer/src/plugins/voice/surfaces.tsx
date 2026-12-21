import type { FC } from 'react'
import { DictationHost } from './DictationHost'
import { ReadAloudBar } from './ReadAloudBar'
import { SpokenToolHost } from './SpokenToolHost'
import { TalkHost } from './TalkHost'

export const panels: Record<string, FC<{ agentId?: string }>> = { host: DictationHost, talk: TalkHost, readaloud: ReadAloudBar, spoken: SpokenToolHost }
