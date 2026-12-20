import { useSyncExternalStore } from 'react'

export const isGlass = (): boolean => document.documentElement.classList.contains('glass')

function subscribe(cb: () => void): () => void {
  const mo = new MutationObserver(cb)
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => mo.disconnect()
}

/** True while Liquid Glass is on (html.glass). TSX that renders glass-only DOM gates on this. */
export const useGlass = (): boolean => useSyncExternalStore(subscribe, isGlass, () => false)
