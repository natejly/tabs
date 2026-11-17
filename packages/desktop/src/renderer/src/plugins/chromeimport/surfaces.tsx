import type { FC } from 'react'
import { BrowserSettings } from './BrowserSettings'
import { ThisPageChip } from './ThisPageChip'

export const settingsSections: Record<string, FC> = { browser: BrowserSettings }
export const panels: Record<string, FC<{ agentId?: string }>> = { 'this-page': ThisPageChip }
