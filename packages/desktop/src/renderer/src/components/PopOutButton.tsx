import type { PanelItem } from '../lib/panel'
import { canPopOut, popOut } from '../lib/popout'
import { FullView } from './FullView'
import { Viewer } from './Viewer'
import { useState } from 'react'

/** `run()` pops the item out into its own window; without the desktop bridge `view` is the fullscreen viewer to render in place. */
export function usePopOut(item: PanelItem) {
  const [full, setFull] = useState(false)
  return {
    run: () => { if (!popOut(item)) setFull(true) },
    view: full ? <FullView onBack={() => setFull(false)}><Viewer item={item} fullscreen /></FullView> : null,
  }
}

/** "Pop out": its own window on the desktop app, fullscreen in place in a browser. Documents, canvases and files only. `inFull`: already fullscreen, so a browser has nothing more to offer. */
export function PopOutButton({ item, inFull }: { item: PanelItem; inFull?: boolean }) {
  const p = usePopOut(item)
  if (!canPopOut(item.type) || (inFull && !window.desktop?.popOut)) return null
  return <><button type="button" className="btn sm ghost" onClick={(e) => { e.stopPropagation(); p.run() }}>Pop out</button>{p.view}</>
}
