import { type TabViewProps } from '../lib/tabKinds'
import { BrowserTab } from '../plugins/boathouse-browser/BrowserTab'

/** `botweb` tab: a page the Bot opened, as a real tab. The webview is mounted by BotWebHost and drawn over this tab's stage; the toolbar, Steps and Take over are BrowserTab's. Closing the tab ends the page, and a take-over made here ends with it (server side). */
export function BotWebTab({ tab }: TabViewProps) {
  return <div className="wb-item"><BrowserTab agentId={tab.botId} tabId={tab.id} pageKey={tab.ref} /></div>
}
