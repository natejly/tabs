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

export function useSendMode(id: string): SendMode | undefined {
  return useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => modes.get(id))
}
