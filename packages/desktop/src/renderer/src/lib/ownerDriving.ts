import { useSyncExternalStore } from 'react'
import { OWNER_HOLD_MS } from '@boathouse/protocol'

/** Tabs (by guest webContents id) the owner is using right now: main saw real input there, and the server pauses the Bot's acts on it for the same OWNER_HOLD_MS. */
let on: ReadonlySet<number> = new Set()
const timers = new Map<number, ReturnType<typeof setTimeout>>()
const subs = new Set<() => void>()
const set = (s: ReadonlySet<number>) => { on = s; subs.forEach((f) => f()) }

export function noteOwnerInput(guestId: number): void {
  clearTimeout(timers.get(guestId))
  timers.set(guestId, setTimeout(() => { timers.delete(guestId); set(new Set([...on].filter((g) => g !== guestId))) }, OWNER_HOLD_MS))
  if (!on.has(guestId)) set(new Set([...on, guestId]))
}
export const useOwnerDriving = (guestId?: number | null): boolean => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => guestId !== undefined && guestId !== null && on.has(guestId))
