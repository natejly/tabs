import type { FC } from 'react'
import type { WidgetProps } from '../../widgets/kit'
import { calRenderers } from './cal'
import { mailRenderers } from './mail'
export { reviews } from './review'

export const renderers: Record<string, FC<WidgetProps>> = { ...mailRenderers, ...calRenderers }
