import type { FC } from 'react'
import { MeetingHost } from './MeetingHost'

export const panels: Record<string, FC<{ agentId?: string }>> = { host: MeetingHost }
