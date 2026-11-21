import { useCallback, useRef } from 'react'
import { PopOutProvider, type CanvasMsg } from '../context'
import { popRefetch, type PopItem } from '../lib/popout'
import { useEvents } from '../useEvents'
import { Viewer } from './Viewer'

/** The root of a pop-out window (`#/pop/<type>/<id>`): just the Viewer, fed by its own event stream. No sidebar, no App. */
export function PopOut({ item }: { item: PopItem }) {
  const subs = useRef(new Set<(m: CanvasMsg) => void>())
  const subscribeCanvas = useCallback((cb: (m: CanvasMsg) => void) => { subs.current.add(cb); return () => { subs.current.delete(cb) } }, [])
  const opened = useRef(false)
  useEvents({
    onMessage: (m) => { const c = popRefetch(m, item); if (c) subs.current.forEach((cb) => cb(c)) },
    // After a reconnect the item may have changed unseen: version -1 never matches, so the viewer refetches.
    onOpen: () => { if (opened.current) subs.current.forEach((cb) => cb({ type: 'updated', id: item.id, version: -1 })); opened.current = true },
  }, [item.id])
  return (
    <PopOutProvider subscribeCanvas={subscribeCanvas}>
      <div className="fullview popout" role="main">
        <Viewer item={item} fullscreen actions={<button type="button" className="btn sm ghost" onClick={() => void window.desktop.dock?.(item).catch(() => {})}>Dock</button>} />
      </div>
    </PopOutProvider>
  )
}
