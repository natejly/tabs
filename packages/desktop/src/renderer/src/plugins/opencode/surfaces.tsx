import type { FC } from 'react'
import { CodingEngine, OpenCodeSettings } from './OpenCodeSettings'

export const settingsSections: Record<string, FC> = { engine: OpenCodeSettings, 'coding-engine': CodingEngine }
