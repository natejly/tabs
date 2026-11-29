import type { FC } from 'react'
import { ProfilesCard } from './ProfilesCard'
import { SessionAutoOpen } from './sessions/SessionAutoOpen'

export const settingsSections: Record<string, FC> = { accounts: ProfilesCard }
export const panels: Record<string, FC> = { autoOpen: SessionAutoOpen }
