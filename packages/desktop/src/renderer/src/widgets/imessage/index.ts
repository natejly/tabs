import type { FC } from 'react'
import type { WidgetProps } from '../kit'
import { Thread, Threads } from './messages'

export const renderers: Record<string, FC<WidgetProps>> = { 'imessage.threads': Threads, 'imessage.thread': Thread }
