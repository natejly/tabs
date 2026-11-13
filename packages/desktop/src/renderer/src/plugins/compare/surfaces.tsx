import type { FC } from 'react'
import { CompareButton, CompareHost } from './Compare'
import './compare.css'

export const panels: Record<string, FC<{ agentId?: string }>> = { button: CompareButton, host: CompareHost }
