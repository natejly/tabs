import type { FC } from 'react'
import { CodingEngine } from './CodingEngine'
import { ProfilesCard } from './ProfilesCard'
import { SessionAutoOpen } from './sessions/SessionAutoOpen'

export const settingsSections: Record<string, FC> = { 'coding-engine': CodingEngine, accounts: ProfilesCard }
export const panels: Record<string, FC> = { autoOpen: SessionAutoOpen }
