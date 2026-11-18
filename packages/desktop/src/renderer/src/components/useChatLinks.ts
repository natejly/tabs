import { useEffect, useRef } from 'react'
import { isWebUrl } from '../../../shared/webUrl'
import { useApp } from '../context'
import { on } from '../lib/bus'
import { openItem } from '../lib/stage'
import { newWebTab } from '../lib/webTab'

/** A link in chat opens as a page tab on the Stage, in the open chat's owner's browser (⌘-click: beside). Nothing listening (settings, a viewer): the link goes to the system browser. */
export function useChatLinks(): void {
  const { selected, selectedCrew, agents } = useApp()
  const owner = selected ?? agents.find((a) => selectedCrew?.memberIds.includes(a.id)) ?? agents.find((a) => a.isMain) ?? agents[0]
  const ref = useRef(owner); ref.current = owner
  useEffect(() => on('open-link', (d) => {
    const l = d as { href: string; beside: boolean; handled: boolean }
    if (!isWebUrl(l.href) || !ref.current) return
    l.handled = true
    openItem(newWebTab(ref.current.id, l.href), l.beside ? { beside: true } : {})
  }), [])
}
