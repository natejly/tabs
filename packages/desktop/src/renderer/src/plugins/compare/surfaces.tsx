import type { FC } from 'react'
import { CompareBar } from './CompareBar'
import { CompareHost } from './Compare'
import './compare.css'

export const panels: Record<string, FC<{ agentId?: string; thread?: { sessionId: string } }>> = { host: CompareHost, bar: CompareBar }
