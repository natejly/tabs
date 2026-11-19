import { useSyncExternalStore } from 'react'

// Per-device, default on; every access is guarded (private windows, blocked storage). An in-memory copy keeps the toggle live when writes fail.
export const KEY = 'boathouse.avatarPresence'

export function makePref(store: () => Pick<Storage, 'getItem' | 'setItem'> = () => localStorage) {
  let mem: boolean | null = null
  return {
    get(): boolean { if (mem !== null) return mem; try { return store().getItem(KEY) !== '0' } catch { return true } },
    set(on: boolean): void { mem = on; try { store().setItem(KEY, on ? '1' : '0') } catch { /* unavailable */ } },
    forget(): void { mem = null },
  }
}

const pref = makePref()
const subs = new Set<() => void>()
const emit = () => { for (const f of subs) f() }
export const setAvatarPref = (on: boolean): void => { pref.set(on); emit() }
// Another window flipped it.
if (typeof addEventListener === 'function') addEventListener('storage', (e) => { if (e.key === KEY) { pref.forget(); emit() } })
export const useAvatarPref = (): boolean => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, pref.get, pref.get)
