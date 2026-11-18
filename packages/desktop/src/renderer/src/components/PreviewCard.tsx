import { useMemo } from 'react'
import { useApp } from '../context'
import { findPreviewUrls, previewLabel } from '../../../shared/previewUrl'
import { Icon } from './icons'
import { Button } from '../ui'

/** Under a finished Bot reply that names a server on this Mac (localhost, 127.0.0.1, 0.0.0.0): one tap opens it beside the chat. */
export function PreviewCard({ text, agentId }: { text: string; agentId: string }) {
  const { openInLibrary } = useApp()
  const url = useMemo(() => findPreviewUrls(text)[0], [text])
  if (!url) return null
  const label = previewLabel(url)
  return (
    <div className="preview-card">
      <Icon name="globe" size={16} />
      <div className="grow"><strong className="truncate">{label}</strong><span className="hint">Running on this Mac</span></div>
      <Button type="button" onClick={() => openInLibrary({ type: 'preview', id: url, kind: 'url', title: label }, agentId)} size="sm">Open preview</Button>
    </div>
  )
}
