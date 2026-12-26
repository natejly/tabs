import { createContext, useContext, useRef, useState, type ReactNode } from 'react'
import { touchKeys } from '../lib/keepAlive'

// ponytail: keep the last 8 visited views mounted; the oldest unmount. Raise it if switching back feels cold, lower it if memory matters.
export const KEEP_ALIVE_MAX = 8

export const ViewActive = createContext(true)
/** False while this view is mounted but hidden. Gate window listeners, focus grabs and polling on it. */
export const useViewActive = (): boolean => useContext(ViewActive)

/** False for a shown pane that has no live stream slot (the Stage hands them out: each stream counts against the browser's 6 connections per origin). */
export const StreamSlot = createContext(true)
/** Gate a view's event stream on this, not on ViewActive alone: shown, and holding a slot. */
export const useStreamActive = (): boolean => useViewActive() && useContext(StreamSlot)

/** Keeps visited views mounted (hidden) so switching back is instant and keeps scroll, drafts and live state. With `alive` (the caller's open keys, e.g. open tabs) there is no LRU: a key unmounts only when it leaves that list. */
export function KeepAlive({ active, render, max = KEEP_ALIVE_MAX, alive }: { active: string | null; render(key: string): ReactNode; max?: number; alive?: readonly string[] }) {
  const parent = useViewActive() // nested: hidden if any ancestor is
  const [seen, setSeen] = useState<string[]>(() => (active ? [active] : []))
  let keys = seen
  if (active && seen[seen.length - 1] !== active) { keys = touchKeys(seen, active, alive ? Infinity : max); setSeen(keys) }
  const left = useRef(new Set<string>()) // views that have been behind another: coming back is instant, not a fade in from blank
  if (alive && keys.some((k) => !alive.includes(k))) { keys = keys.filter((k) => alive.includes(k)); setSeen(keys) } // adjust during render, no extra paint
  return (
    <>
      {keys.map((k) => {
        const on = k === active
        const live = on && parent
        if (!on) left.current.add(k)
        // display:contents keeps the visible view a direct flex child of .main
        return <div key={k} hidden={!on} data-seen={left.current.has(k) || undefined} style={on ? { display: 'contents' } : undefined}><ViewActive.Provider value={live}>{render(k)}</ViewActive.Provider></div>
      })}
    </>
  )
}
