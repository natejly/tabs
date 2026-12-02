import type { FC } from 'react'
import { CodexSettings } from './CodexSettings'
import { PlanMeter } from './PlanMeter'

export const settingsSections: Record<string, FC> = { status: CodexSettings }

/** Usage bars the model picker shows under this route (keyed by the picker's route key). */
export const routeMeters: Record<string, FC> = { chatgpt: PlanMeter }
