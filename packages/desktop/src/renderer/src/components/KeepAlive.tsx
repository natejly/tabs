import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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

/** One kept view. On hiding, what it has drawn is marked, so coming back doesn't fade it in from blank. The elements are marked, not the wrapper: what mounts here later has not been shown and still fades. */
function Kept({ on, live, children }: { on: boolean; live: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!on) for (const el of ref.current!.querySelectorAll('.chat, .page, .setup-shell, .stage-item:not(.kept, .pane-empty)')) el.setAttribute('data-shown', '') // never cleared, so nothing replays
  }, [on])
  // display:contents keeps the visible view a direct flex child of .main
  return <div ref={ref} hidden={!on} style={on ? { display: 'contents' } : undefined}><ViewActive.Provider value={live}>{children}</ViewActive.Provider></div>
}

/** Keeps visited views mounted (hidden) so switching back is instant and keeps scroll, drafts and live state. With `alive` (the caller's open keys, e.g. open tabs) there is no LRU: a key unmounts only when it leaves that list. */
export function KeepAlive({ active, render, max = KEEP_ALIVE_MAX, alive }: { active: string | null; render(key: string): ReactNode; max?: number; alive?: readonly string[] }) {
  const parent = useViewActive() // nested: hidden if any ancestor is
  const [seen, setSeen] = useState<string[]>(() => (active ? [active] : []))
  let keys = seen
  if (active && seen[seen.length - 1] !== active) { keys = touchKeys(seen, active, alive ? Infinity : max); setSeen(keys) }
  if (alive && keys.some((k) => !alive.includes(k))) { keys = keys.filter((k) => alive.includes(k)); setSeen(keys) } // adjust during render, no extra paint
  return (
    <>
      {keys.map((k) => <Kept key={k} on={k === active} live={k === active && parent}>{render(k)}</Kept>)}
    </>
  )
}
