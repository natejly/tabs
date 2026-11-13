import type { ViewerProps } from './Viewer'
import { escClose, ViewerHeader } from './viewer/ViewerHeader'
import { BrowserTab } from '../plugins/boathouse-browser/BrowserTab'

/** Side-panel host for the Browser tab: `item.id` is the Bot whose browser it shows. */
export function BrowserViewer({ item, ...host }: ViewerProps) {
  return (
    <div className="viewer" onKeyDown={escClose(host)}>
      <ViewerHeader {...host} item={item} kind="ui" title={item.title} />
      <div className="viewer-body"><BrowserTab agentId={item.id} /></div>
    </div>
  )
}
