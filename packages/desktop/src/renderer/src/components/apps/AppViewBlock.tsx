import type { AppRow } from '@boathouse/protocol'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { appViews, viewsWhenNotReady } from './views'

/** An app's own settings view mounted in a Settings section (Notifications, Privacy), under the same rules as its detail page: only while the app is ready, or its view says it shows anyway. */
export function AppViewBlock({ id, bare }: { id: string; /** Merged into another row: no registry mark of its own. */ bare?: boolean }) {
  const [row, setRow] = useState<AppRow | null>(null)
  const load = useCallback(() => { api.managePlugins().then((rs) => setRow(rs.find((r) => r.id === id) ?? null)).catch(() => setRow(null)) }, [id])
  useEffect(load, [load])
  const V = appViews[id]
  if (!V || !row || !(row.state === 'ready' || V.showWhenNotReady || viewsWhenNotReady.has(id))) return null
  return <V plugin={row} onChanged={load} setting={bare ? undefined : `apps.view.${row.id}`} />
}
