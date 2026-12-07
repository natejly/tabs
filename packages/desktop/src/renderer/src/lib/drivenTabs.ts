import { useSyncExternalStore } from 'react'

/**
 * Web tabs a Bot is driving right now (their item ids), and where each came from. The tab strip draws a driven page in that Bot's group and not in the owner's list;
 * it is the same item and the same webview, so only its place changes (never a reload). `origin` is the Bot whose tab set held it, so Take back puts it home again.
 */
interface Driven { driver: string; origin: string }
const m = new Map<string, Driven>()
const origins = new Map<string, string>()
let ver = 0
const subs = new Set<() => void>()
const bump = (): void => { ver++; subs.forEach((f) => f()) }
const subscribe = (f: () => void): (() => void) => (subs.add(f), () => void subs.delete(f))

/** The owner is about to hand this tab over from `origin`'s tab set. */
export const rememberOrigin = (id: string, origin: string): void => void origins.set(id, origin)
export const forgetOrigin = (id: string): void => void origins.delete(id)
export const drivenBy = (id: string): string | undefined => m.get(id)?.driver
export const isDriven = (id: string): boolean => m.has(id)
/** Marks the tab driven (driver id) or free (null). When a drive ends, returns the Bot whose tab set it came from, so the caller can move it home. */
export function setDriven(id: string, driver: string | null, fallbackOrigin: string): string | undefined {
  if (driver) {
    const cur = m.get(id)
    if (cur?.driver === driver) return undefined
    m.set(id, { driver, origin: origins.get(id) ?? cur?.origin ?? fallbackOrigin }); origins.delete(id); bump()
    return undefined
  }
  const was = m.get(id)
  if (!was) return undefined
  m.delete(id); bump()
  return was.origin
}
/** Redraws on any change; read `isDriven` / `drivenBy` after. */
export const useDriven = (): number => useSyncExternalStore(subscribe, () => ver)
export const resetDriven = (): void => { m.clear(); origins.clear(); bump() }
