import type { FC } from 'react'
import { BrowserSettings } from './BrowserSettings'
import { ChromeLogins } from './ChromeLogins'
import { ThisPageChip } from './ThisPageChip'

export const settingsSections: Record<string, FC> = { logins: ChromeLogins, browser: BrowserSettings }
export const panels: Record<string, FC<{ agentId?: string }>> = { 'this-page': ThisPageChip }
