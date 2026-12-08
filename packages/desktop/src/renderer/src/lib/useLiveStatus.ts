import { useEffect, useRef, useState } from 'react'

/** A status that stays current: loaded on mount, again whenever `deps` change (a turn ended, a limit notice arrived), every `ms` while the window is visible,
 *  and when it comes back into view. A failed read keeps the last good value (stale beats a blank bar). */
export function useLiveStatus<T>(load: () => Promise<T>, deps: readonly unknown[], ms = 60_000): T | null {
  const [v, setV] = useState<T | null>(null)
  const fn = useRef(load)
  fn.current = load
  useEffect(() => {
    let live = true
    const go = () => { void fn.current().then((x) => { if (live) setV(x) }, () => undefined) }
    go()
    const t = setInterval(() => { if (document.visibilityState === 'visible') go() }, ms)
    const vis = () => { if (document.visibilityState === 'visible') go() }
    document.addEventListener('visibilitychange', vis)
    return () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', vis) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` is the caller's refresh trigger
  }, [ms, ...deps])
  return v
}
