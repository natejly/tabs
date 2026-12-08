import { useMemo } from 'react'
import { useApp } from '../context'

/** Whose Stage this is: the open chat's Bot, or a crew and its members. Its pages and items are what the Stage shows (your own pages always show). */
export function useStageScope(): { owner: string | null; bots: ReadonlySet<string> } {
  const { selected, selectedCrew } = useApp()
  const owner = selected?.id ?? selectedCrew?.id ?? null
  const members = selectedCrew?.memberIds.join(',') ?? ''
  const bots = useMemo(() => new Set([...(owner ? [owner] : []), ...(members ? members.split(',') : [])]), [owner, members])
  return { owner, bots }
}
