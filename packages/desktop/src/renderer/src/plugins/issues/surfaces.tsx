import type { FC } from 'react'
import { IssuesLauncher } from './IssuesTab'

export const panels: Record<string, FC<{ agentId?: string }>> = { issues: IssuesLauncher }
