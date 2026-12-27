import type { FC } from 'react'
import { BotLogins } from './BotLogins'
import { BrowserSettings } from './BrowserSettings'

export const settingsSections: Record<string, FC> = { browser: BrowserSettings }
// The Bot's Details tab mounts every enabled panel of the `bot-setup` slot, under Computer and logins.
export const panels: Record<string, FC<{ agentId?: string }>> = { logins: BotLogins }
