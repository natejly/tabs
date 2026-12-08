import { useEffect } from 'react'
import { syncCodeDock } from '../claude-code/dock'

/** Coding has no dock dashboard. Clear any session icons left from an older build. */
export function CodeDockHost() {
  useEffect(() => { syncCodeDock([], { open() {}, stop() {}, Detail: () => () => null, Settings: () => null }) }, [])
  return null
}
