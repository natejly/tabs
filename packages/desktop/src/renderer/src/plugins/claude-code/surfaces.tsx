import type { FC } from 'react'
import { CodingEngine } from './CodingEngine'
import { PeersSettings } from './PeersSettings'
import { ProfilesCard } from './ProfilesCard'
import { SessionAutoOpen } from './sessions/SessionAutoOpen'
import { SessionKeys } from './sessions/SessionKeys'

export const settingsSections: Record<string, FC> = { 'coding-engine': CodingEngine, accounts: ProfilesCard, peers: PeersSettings }
export const panels: Record<string, FC> = { autoOpen: SessionAutoOpen, sessionKeys: SessionKeys }
