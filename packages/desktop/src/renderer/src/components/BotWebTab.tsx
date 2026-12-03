import { useEffect } from 'react'
import { modOnly } from '../lib/keynav'
import { type TabViewProps } from '../lib/tabKinds'
import { botWebCtl } from '../lib/botWeb'
import { BrowserTab } from '../plugins/boathouse-browser/BrowserTab'

/** `botweb` tab: a page the Bot opened, as a real tab. The webview is mounted by BotWebHost and drawn over this tab's stage; the toolbar, Steps and Take over are BrowserTab's. Closing the tab ends the page, and a take-over made here ends with it. ⌘[ and ⌘] are Back and Forward, as in an owner's tab. */
export function BotWebTab({ tab, focused }: TabViewProps) {
  useEffect(() => {
    if (!focused) return
    const mac = /Mac/.test(navigator.platform)
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !modOnly(e, mac) || e.altKey || e.shiftKey || (e.code !== 'BracketLeft' && e.code !== 'BracketRight')) return
      e.preventDefault(); const c = botWebCtl(tab.ref); if (e.code === 'BracketLeft') c?.back(); else c?.forward()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [focused, tab.ref])
  return <div className="wb-item"><BrowserTab agentId={tab.botId} tabId={tab.id} pageKey={tab.ref} /></div>
}
