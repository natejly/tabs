import { useMemo } from 'react'
import { Viewer } from '../../components/Viewer'
import type { ViewerHost } from '../../components/viewer/ViewerHeader'
import type { PanelItem } from '../../lib/panel'

export interface FileReviewProps extends ViewerHost {
  /** The file (a Bot file id). */
  fileId: string
  /** The Bot whose chat "Ask <Bot> about / to change this" goes to. Defaults to the file's Bot, then the open chat's. */
  agentId?: string
  /** Shown until the file loads. */
  title?: string
  /** Open straight into the editor with the caret in it (a new empty note). */
  edit?: boolean
}

/**
 * Review and light-edit one Bot file, wherever a workspace puts it (side pane, full viewer, a `file` tab):
 * the Bot's unreviewed change as a diff (Keep / Revert), a highlighted read view and a textarea editor with Save + Cmd+S, markdown edited in place,
 * "Ask <Bot> to change this" on selected lines, Open in VS Code / Reveal. Binary kinds get their own viewers. It is the existing file viewer with those parts in it, so it needs
 * only the app context (agents, navigation), not a panel; host props (onClose, expanded...) are optional and pass through to the header.
 */
export function FileReview({ fileId, agentId, title = '', edit, ...host }: FileReviewProps) {
  const item = useMemo<PanelItem>(() => ({ type: 'file', id: fileId, title, ...(edit ? { edit } : {}) }), [fileId, title, edit])
  return <Viewer {...host} item={item} agentId={agentId} />
}

export default FileReview
