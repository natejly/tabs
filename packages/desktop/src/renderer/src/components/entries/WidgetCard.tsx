import type { Entry } from '@boathouse/protocol'
import { useEffect, useState } from 'react'
import { api } from '../../api'
import { Skeleton } from '../../ui'
import { WidgetFrame } from '../../widgets/WidgetFrame'
import { loadWidgets, renderers, widgetsReady } from '../../widgets/registry'

/** An interactive card: the frame owns busy/error/done; the per-type renderer comes from widgets/<plugin>/. */
export function WidgetCard({ entry }: { entry: Entry & { body: Extract<Entry['body'], { kind: 'widget' }> } }) {
  const [on, setOn] = useState(widgetsReady())
  useEffect(() => { let dead = false; void loadWidgets().then(() => { if (!dead) setOn(true) }); return () => { dead = true } }, [])
  if (!on) return <div className="wg" aria-busy="true"><div className="wg-card" style={{ minHeight: 96 }}><Skeleton /></div></div>
  return <WidgetFrame entry={entry} renderers={renderers} post={(id, action, input) => api.widgetAction(id, action, input)} />
}
