import type { FC } from 'react'
import { BotFileHost, ImportBot } from './BotFileDialogs'

export const panels: Record<string, FC> = { botfile: BotFileHost, import: ImportBot }
