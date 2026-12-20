import type { PanelItem } from '../lib/panel'
import { canPopOut, popOut } from '../lib/popout'
import { FullView } from './FullView'
import { Viewer } from './Viewer'
import { useState } from 'react'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/** `run()` pops the item out into its own window; without the desktop bridge `view` is the fullscreen viewer to render in place. */
export function usePopOut(item: PanelItem) {
  const [full, setFull] = useState(false)
  return {
    run: () => { const fail = () => setFull(true); if (!popOut(item, fail)) fail() },
    view: full ? <FullView onEscape={() => setFull(false)}><Viewer item={item} noPopOut onClose={() => setFull(false)} /></FullView> : null,
  }
}

/** "Pop out" for chat cards (file and canvas): its own window on the desktop app, fullscreen in place in a browser. Viewers get theirs from the shell header. */
export function PopOutButton({ item }: { item: PanelItem }) {
  const p = usePopOut(item)
  if (!canPopOut(item.type)) return null
  const go = (e: { stopPropagation(): void }) => { e.stopPropagation(); p.run() }
  return <><Button type="button" onClick={go} variant="ghost" size="sm">{t('Pop out')}</Button>{p.view}</>
}
