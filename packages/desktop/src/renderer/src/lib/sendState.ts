import { useSyncExternalStore } from 'react'

/** Owner messages sent while the Bot works, by message id: "steered" folds into the running turn, "queued" waits for it. Cleared once the Bot answers (see `pendingSendMode`). */
export type SendMode = 'steered' | 'queued'
const modes = new Map<string, SendMode>()
const subs = new Set<() => void>()
const emit = () => subs.forEach((f) => f())

export function markSend(id: string, mode: SendMode): void { if (modes.get(id) !== mode) { modes.set(id, mode); emit() } }
export function clearSend(id: string): void { if (modes.delete(id)) emit() }

/** The chip to show on a user bubble: only while no Bot reply follows it in the transcript. */
export function pendingSendMode(mode: SendMode | undefined, answered: boolean): SendMode | undefined { return answered ? undefined : mode }

/** The chip's words, from what the server did (its reply mode and the entry's flags), never a client guess. A Stop's "Not sent" wins; no chip until the server has answered. */
export function sendChipText(o: { unsent?: boolean; steering?: boolean; mode?: SendMode; answered: boolean }): string | undefined {
  if (o.unsent) return 'Not sent'
  if (o.steering) return 'Steering…'
  const m = pendingSendMode(o.mode, o.answered)
  return m === 'steered' ? 'Steered' : m === 'queued' ? 'Queued' : undefined
}

export function useSendMode(id: string): SendMode | undefined {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => modes.get(id))
}
