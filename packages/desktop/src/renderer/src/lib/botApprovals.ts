import { useEffect, useSyncExternalStore } from 'react'
import type { PendingApproval } from '@boathouse/protocol'
import { api } from '../api'

/** One poll of the owner's pending approvals for the whole window (tabs and bars share it). Runs only while something uses it. */
let list: PendingApproval[] = []
let timer: ReturnType<typeof setInterval> | undefined
let refs = 0
const subs = new Set<() => void>()
export function refreshPending(): void { api.pendingApprovals().then((l) => { if (JSON.stringify(l) !== JSON.stringify(list)) { list = l; subs.forEach((f) => f()) } }).catch(() => {}) }
export function usePendingApprovals(): readonly PendingApproval[] {
  useEffect(() => {
    if (refs++ === 0) { refreshPending(); timer = setInterval(refreshPending, 1500) }
    return () => { if (--refs === 0) { clearInterval(timer); timer = undefined } }
  }, [])
  return useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => list)
}
