import { useSyncExternalStore } from 'react'

/** Approvals something on screen shows right now, by id. */
function makeShown() {
  const shown = new Map<string, number>()
  let snap: ReadonlySet<string> = new Set()
  const subs = new Set<() => void>()
  const emit = (): void => { snap = new Set(shown.keys()); subs.forEach((f) => f()) }
  return {
    /** Mark `approvalId` as shown until the returned function runs. */
    show(approvalId: string): () => void {
      shown.set(approvalId, (shown.get(approvalId) ?? 0) + 1)
      emit()
      return () => { const n = (shown.get(approvalId) ?? 1) - 1; if (n > 0) shown.set(approvalId, n); else shown.delete(approvalId); emit() }
    },
    use: (): ReadonlySet<string> => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => snap),
  }
}
const inline = makeShown(), bar = makeShown()

/** Approvals an open tab already shows inline (a coding session tab in front). The Stage's needs-you toast skips these, and the chat's card folds up. */
export const showInline = inline.show, useInlineAsks = inline.use
/** Approvals the Bot's page in front asks in the bar under its toolbar. The toast skips these too; the chat's card stays as it is. */
export const showBarAsk = bar.show, useBarAsks = bar.use
