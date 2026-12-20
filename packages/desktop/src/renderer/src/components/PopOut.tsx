import { useCallback, useEffect, useRef } from 'react'
import { PopOutProvider, type CanvasMsg } from '../context'
import { dismissLayer, isCloseKey } from '../lib/closeKey'
import { useForwardedKeys } from '../lib/forwardedKeys'
import { popRefetch, type ViewerPop } from '../lib/popout'
import { useEvents } from '../useEvents'
import { Viewer } from './Viewer'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/** The root of a pop-out window (`#/pop/<type>/<id>`): just the Viewer, fed by its own event stream. No sidebar, no App. */
export function PopOut({ item }: { item: ViewerPop }) {
  const subs = useRef(new Set<(m: CanvasMsg) => void>())
  const subscribeCanvas = useCallback((cb: (m: CanvasMsg) => void) => { subs.current.add(cb); return () => { subs.current.delete(cb) } }, [])
  const opened = useRef(false)
  useForwardedKeys() // ⌘W from a frame in the window (main/appKeys.ts sends only that chord here)
  // The menu no longer owns Cmd+W (Close Window is Cmd+Shift+W): here it dismisses an open menu or dialog, else closes this window.
  useEffect(() => {
    const mac = /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => { if (!isCloseKey(e, mac)) return; e.preventDefault(); if (!e.repeat && !dismissLayer()) window.close() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  useEvents({
    onMessage: (m) => { const c = popRefetch(m, item); if (c) subs.current.forEach((cb) => cb(c)) },
    // After a reconnect the item may have changed unseen: version -1 never matches, so the viewer refetches.
    onOpen: () => { if (opened.current) subs.current.forEach((cb) => cb({ type: 'updated', id: item.id, version: -1 })); opened.current = true },
  }, [item.id])
  return (
    <PopOutProvider subscribeCanvas={subscribeCanvas}>
      <div className="fullview popout" role="main">
        <Viewer item={item} actions={<Button type="button" onClick={() => void window.desktop.dock?.(item).catch(() => {})} variant="ghost" size="sm">{t('Dock')}</Button>} />
      </div>
    </PopOutProvider>
  )
}
