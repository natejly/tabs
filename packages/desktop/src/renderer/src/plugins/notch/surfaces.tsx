import type { FC } from 'react'
import { NotchHost, NotchSettings } from '../../components/Notch'

export const panels: Record<string, FC<{ agentId?: string }>> = { host: NotchHost }
export const settingsSections: Record<string, FC> = { notch: NotchSettings }
