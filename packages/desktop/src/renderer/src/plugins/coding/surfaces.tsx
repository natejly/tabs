import type { FC } from 'react'
import { CodeDockHost } from '../../components/code/CodeDockHost'

export const panels: Record<string, FC<{ agentId?: string }>> = { host: CodeDockHost }
