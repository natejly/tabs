import type { FC } from 'react'
import type { WidgetProps } from '../kit'
import { calRenderers } from './cal'
import { mailRenderers } from './mail'

export const renderers: Record<string, FC<WidgetProps>> = { ...mailRenderers, ...calRenderers }
