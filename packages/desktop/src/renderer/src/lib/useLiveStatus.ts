import { useEffect, useRef, useState } from 'react'
import { onWindowShown, windowShown } from './windowShown'

/** A status that stays current: loaded on mount, again whenever `deps` change (a turn ended, a limit notice arrived), every `ms` while the window is on screen,
 *  and when it comes back into view. A read still on its way is not asked for again: a server that hangs must not collect them (six connections per origin serve the whole app).
 *  A failed read keeps the last good value (stale beats a blank bar). */
export function useLiveStatus<T>(load: () => Promise<T>, deps: readonly unknown[], ms = 60_000): T | null {
  const [v, setV] = useState<T | null>(null)
  const fn = useRef(load)
  fn.current = load
  useEffect(() => {
    let live = true, busy = false
    const go = () => {
      if (busy) return
      busy = true
      void fn.current().then((x) => { if (live) setV(x) }, () => undefined).then(() => { busy = false })
    }
    go()
    const again = () => { if (windowShown()) go() }
    const t = setInterval(again, ms), off = onWindowShown(again)
    return () => { live = false; clearInterval(t); off() }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` is the caller's refresh trigger
  }, [ms, ...deps])
  return v
}
