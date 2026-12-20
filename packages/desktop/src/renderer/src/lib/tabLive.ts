import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

/** What a page tab's chip shows about its live page: loading (spinner), audible (speaker, click mutes), muted, crashed (sad icon). WebTab publishes it while mounted. */
export interface TabLive { loading: boolean; audible: boolean; muted: boolean; crashed: boolean; /** Memory Saver freed the page (the chip shows Chrome's dotted ring); it reloads when the tab opens. */ discarded?: boolean; /** camera/microphone/screen a page was allowed (the recording dot) */ capture?: boolean; host?: string; mute?(): void; setMute?(m: boolean): void; guest?(): number | null }
const live = new Map<string, TabLive>()
const subs = new Set<() => void>()
/** The live pages' chip state, for "Mute site" (every open tab on one host). */
export const liveTabs = (): [string, TabLive][] => [...live.entries()]
const NONE: TabLive = { loading: false, audible: false, muted: false, crashed: false }
export function setTabLive(id: string, s: TabLive | null): void { if (s) live.set(id, s); else live.delete(id); subs.forEach((f) => f()) }
export const tabLiveOf = (id: string): TabLive => live.get(id) ?? NONE
export const useTabLive = (id: string): TabLive => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => live.get(id) ?? NONE)

/** After a page's renderer died: reload it (0.5 s, then 1 s, then 2 s) up to 3 times in 30 s, then leave the crash card for the owner. `recent` = times of the earlier crashes. */
export function crashPlan(recent: readonly number[], now: number): { reload: boolean; delay: number; recent: number[] } {
  const r = recent.filter((t) => now - t < 30_000)
  return { reload: r.length < 3, delay: 500 * 2 ** r.length, recent: [...r, now] }
}

/** Chrome's alert indicator (alert_indicator_button.cc): fades in over 200 ms, stays at least 5 s after the alert ends, then fades out over 1 s. */
export const ALERT_IN = 200, ALERT_HOLD = 5000, ALERT_OUT = 1000
export type AlertPhase = 'on' | 'hold' | 'fade' | 'off'
export function alertPhase(active: boolean, endedAt: number | null, now: number): AlertPhase {
  if (active) return 'on'
  if (endedAt === null) return 'off'
  const d = now - endedAt
  return d < ALERT_HOLD ? 'hold' : d < ALERT_HOLD + ALERT_OUT ? 'fade' : 'off'
}
export function useAlert(active: boolean): AlertPhase {
  const ended = useRef<number | null>(null), was = useRef(active), [, tick] = useState(0)
  if (active) { ended.current = null; was.current = true } else if (was.current) { ended.current = Date.now(); was.current = false }
  useEffect(() => {
    if (active || ended.current === null) return
    const ts = [ALERT_HOLD, ALERT_HOLD + ALERT_OUT].map((ms) => setTimeout(() => tick((n) => n + 1), ms))
    return () => ts.forEach(clearTimeout)
  }, [active])
  return alertPhase(active, ended.current, Date.now())
}
