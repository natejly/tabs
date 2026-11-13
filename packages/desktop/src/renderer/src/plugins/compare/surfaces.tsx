import type { FC } from 'react'
import { CompareBar } from './CompareBar'
import { CompareButton, CompareHost } from './Compare'
import './compare.css'

export const panels: Record<string, FC<{ agentId?: string; thread?: { sessionId: string } }>> = { button: CompareButton, host: CompareHost, bar: CompareBar }
