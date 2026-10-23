import type { CodeNeedsConfirm } from '@boathouse/protocol'

export const needsConfirm = (r: unknown): r is CodeNeedsConfirm => !!r && typeof r === 'object' && (r as CodeNeedsConfirm).needsConfirmation === true

/** Run a start/resume; if the server says free memory is low, ask the owner and resend with confirm=true only on a yes. */
export async function startConfirmed<T>(fn: (confirm: boolean) => Promise<T | CodeNeedsConfirm>, ask: (freeMemoryPct: number) => Promise<boolean>): Promise<T | undefined> {
  const r = await fn(false)
  if (!needsConfirm(r)) return r
  if (!(await ask(r.freeMemoryPct))) return undefined
  const again = await fn(true)
  return needsConfirm(again) ? undefined : again
}
