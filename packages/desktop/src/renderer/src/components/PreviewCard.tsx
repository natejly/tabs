import { useMemo } from 'react'
import { useApp } from '../context'
import { findPreviewUrls, previewLabel } from '../../../shared/previewUrl'
import { Icon } from './icons'
import { Button } from '../ui'
import { t } from '../../../shared/i18n'

/** Under a finished Bot reply that names a server on the server computer (localhost, 127.0.0.1, 0.0.0.0): one tap opens it beside the chat. */
export function PreviewCard({ text, agentId }: { text: string; agentId: string }) {
  const { openInLibrary, instance } = useApp()
  const url = useMemo(() => findPreviewUrls(text)[0], [text])
  if (!url) return null
  const label = previewLabel(url)
  return (
    <div className="preview-card">
      <Icon name="globe" size={16} />
      <div className="grow"><strong className="truncate">{label}</strong><span className="hint">{t('Running on {v0}', { v0: instance?.name ?? 'the server' })}</span></div>
      <Button type="button" onClick={() => openInLibrary({ type: 'preview', id: url, kind: 'url', title: label }, agentId)} size="sm">{t('Open preview')}</Button>
    </div>
  )
}
