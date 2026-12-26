import type { FC } from 'react'
import type { SetupSection } from '../../components/onboarding/sections/types'
import { OtherSessions } from './OtherSessions'
import { cloudRow } from './setupRow'

export const panels: Record<string, FC<{ agentId?: string }>> = { others: OtherSessions }
export const setupSections: Record<string, SetupSection> = { cloud: cloudRow }
