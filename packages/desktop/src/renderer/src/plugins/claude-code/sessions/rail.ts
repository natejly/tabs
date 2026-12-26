import { useSyncExternalStore } from 'react'

/** From this width (px) a coding tab has room for the thread list beside the thread. Below it the list is the Coding page alone. */
export const RAIL_MIN = 900
const KEY = 'boathouse.code.threads' // a new key: the list starts hidden for everyone, whatever the old default left behind
const subs = new Set<() => void>()
const shown = (): boolean => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
export const setRail = (on: boolean): void => { try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* not remembered */ } subs.forEach((f) => f()) }
/** The owner's choice to keep the thread list open, shared by every coding tab. */
export const useRail = (): boolean => useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f) }, shown)
