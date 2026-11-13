import type { TabViewProps } from '../lib/tabKinds'
import { previewLabel } from '../../../shared/previewUrl'
import { Preview } from './Preview'

/** `preview` tab: a local server (`tab.ref` is the URL) or a Bot's .html library file (`tab.item` with kind 'file'). */
export function PreviewTab({ tab }: TabViewProps) {
  const file = tab.item?.kind === 'file'
  return <div className="wb-item"><Preview url={file ? undefined : tab.ref} fileId={file ? tab.item!.id : undefined} agentId={tab.botId} title={tab.title || previewLabel(tab.ref)} /></div>
}
