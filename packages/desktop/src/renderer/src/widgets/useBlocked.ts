import { useEffect, useState } from 'react'
import { api } from '../api'

let cache: { at: number; p: Promise<Set<string>> } | undefined
/** Tool names the owner set to Block in Apps (cached briefly; from GET /api/apps, already used by the Apps page). */
const blockedTools = (): Promise<Set<string>> => {
  if (!cache || Date.now() - cache.at > 15_000)
    cache = { at: Date.now(), p: api.apps().then((rows) => new Set(rows.flatMap((r) => r.tools.filter((t) => t.policy === 'block').map((t) => t.name)))).catch(() => new Set<string>()) }
  return cache.p
}
export function useBlocked(tool: string): boolean {
  const [blocked, set] = useState(false)
  useEffect(() => { let live = true; void blockedTools().then((s) => live && set(s.has(tool))); return () => { live = false } }, [tool])
  return blocked
}
