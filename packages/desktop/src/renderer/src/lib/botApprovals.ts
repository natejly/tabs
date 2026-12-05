import { useEffect, useSyncExternalStore } from 'react'
import type { PendingApproval } from '@boathouse/protocol'
import { api } from '../api'

/** Fallback poll only: every ask arrives and resolves as an 'approval' entry on the global stream, which calls refreshPending (context.tsx), as does each stream (re)connect. */
export const POLL_MS = 30_000
/** One poll of the owner's pending approvals for the whole window (tabs and bars share it). Runs only while something uses it. */
let list: PendingApproval[] = []
let timer: ReturnType<typeof setInterval> | undefined
let refs = 0
const subs = new Set<() => void>()
export function refreshPending(): void { api.pendingApprovals().then((l) => { if (JSON.stringify(l) !== JSON.stringify(list)) { list = l; subs.forEach((f) => f()) } }).catch(() => {}) }
/** The owner just answered this one: it leaves the list now; the next refresh restores it if the answer failed. */
export function dropPending(approvalId: string): void { if (list.some((p) => p.approvalId === approvalId)) { list = list.filter((p) => p.approvalId !== approvalId); subs.forEach((f) => f()) } }
export function usePendingApprovals(): readonly PendingApproval[] {
  useEffect(() => {
    if (refs++ === 0) { refreshPending(); timer = setInterval(refreshPending, POLL_MS) }
    return () => { if (--refs === 0) { clearInterval(timer); timer = undefined } }
  }, [])
  return useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => list)
}
