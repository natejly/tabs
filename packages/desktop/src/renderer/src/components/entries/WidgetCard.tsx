import type { Entry } from '@boathouse/protocol'
import { api } from '../../api'
import { WidgetFrame } from '../../widgets/WidgetFrame'
import { renderers } from '../../widgets/registry'

/** An interactive card: the frame owns busy/error/done; the per-type renderer comes from widgets/<plugin>/. */
export function WidgetCard({ entry }: { entry: Entry & { body: Extract<Entry['body'], { kind: 'widget' }> } }) {
  return <WidgetFrame entry={entry} renderers={renderers} post={(id, action, input) => api.widgetAction(id, action, input)} />
}
