import { useSyncExternalStore } from 'react'

/** What a page tab's chip shows about its live page: loading (spinner), audible (speaker, click mutes), muted, crashed (sad icon). WebTab publishes it while mounted. */
export interface TabLive { loading: boolean; audible: boolean; muted: boolean; crashed: boolean; mute?(): void; guest?(): number | null }
const live = new Map<string, TabLive>()
const subs = new Set<() => void>()
const NONE: TabLive = { loading: false, audible: false, muted: false, crashed: false }
export function setTabLive(id: string, s: TabLive | null): void { if (s) live.set(id, s); else live.delete(id); subs.forEach((f) => f()) }
export const tabLiveOf = (id: string): TabLive => live.get(id) ?? NONE
export const useTabLive = (id: string): TabLive => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => live.get(id) ?? NONE)

/** After a page's renderer died: reload it (0.5 s, then 1 s, then 2 s) up to 3 times in 30 s, then leave the crash card for the owner. `recent` = times of the earlier crashes. */
export function crashPlan(recent: readonly number[], now: number): { reload: boolean; delay: number; recent: number[] } {
  const r = recent.filter((t) => now - t < 30_000)
  return { reload: r.length < 3, delay: 500 * 2 ** r.length, recent: [...r, now] }
}
