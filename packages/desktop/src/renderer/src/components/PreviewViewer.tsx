import { useApp } from '../context'
import type { ViewerProps } from './Viewer'
import { escClose, ViewerHeader } from './viewer/ViewerHeader'
import { Preview } from './Preview'

/** Side-panel host for Preview: the shared viewer header on top. `item.id` is the URL, or the file id when `item.kind` is `file`. */
export function PreviewViewer({ item, ...host }: ViewerProps) {
  const { selectedId } = useApp()
  const file = item.kind === 'file'
  return (
    <div className="viewer" onKeyDown={escClose(host)}>
      <ViewerHeader {...host} item={item} kind="ui" title={item.title} />
      <div className="viewer-body"><Preview url={file ? undefined : item.id} fileId={file ? item.id : undefined} title={item.title} agentId={selectedId ?? undefined} /></div>
    </div>
  )
}
