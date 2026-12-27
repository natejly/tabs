import type { FC } from 'react'
import { ClaudePlan } from './ClaudePlan'
import { DefaultModelNote } from './DefaultModelNote'
import { PlanMeter } from './PlanMeter'

export const settingsSections: Record<string, FC> = { plan: ClaudePlan, default: DefaultModelNote }

/** Usage bars the model picker shows under this route (keyed by the picker's route key). */
export const routeMeters: Record<string, FC> = { 'claude-cli': PlanMeter }
