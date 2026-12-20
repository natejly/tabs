import { useEffect, useState } from 'react'
import { api } from '../../api'
import type { MenuItem } from '../../ui'
import { t } from '../../../../shared/i18n'

/** "Open in VS Code" for the file's Share menu, only when the file has a path on this machine (every text file of a Bot's folder does; a pop-out or a remote server has none). Reveal in Finder is already in that menu. */
export function useEditorItems(fileId: string | undefined, name: string | undefined): MenuItem[] {
  const desk = typeof window !== 'undefined' ? window.desktop : undefined
  const [path, setPath] = useState<string | null>(null)
  useEffect(() => {
    setPath(null)
    if (!fileId || typeof desk?.openInEditor !== 'function') return
    let dead = false
    api.fileLocation(fileId).then((l) => { if (!dead) setPath(l.file ?? null) }).catch(() => { if (!dead) setPath(null) })
    return () => { dead = true }
  }, [fileId, name]) // eslint-disable-line react-hooks/exhaustive-deps
  return path && desk ? [{ label: t('Open in VS Code'), icon: 'code', onSelect: () => void desk.openInEditor(path).catch(() => {}) }] : []
}
