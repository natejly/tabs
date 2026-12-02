import { useSyncExternalStore } from 'react'

/** Approvals an open tab already shows inline (a coding session tab in front). The Stage's needs-you toast skips these, and only these. */
const shown = new Map<string, number>()
let snap: ReadonlySet<string> = new Set()
const subs = new Set<() => void>()
const emit = (): void => { snap = new Set(shown.keys()); subs.forEach((f) => f()) }

/** Mark `approvalId` as shown inline until the returned function runs. */
export function showInline(approvalId: string): () => void {
  shown.set(approvalId, (shown.get(approvalId) ?? 0) + 1)
  emit()
  return () => { const n = (shown.get(approvalId) ?? 1) - 1; if (n > 0) shown.set(approvalId, n); else shown.delete(approvalId); emit() }
}
export const useInlineAsks = (): ReadonlySet<string> => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => snap)
