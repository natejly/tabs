import { EmptyState, Spinner } from '../../../ui'
import type { TabViewProps } from '../../../lib/tabKinds'
import { usePoll } from '../../coding/hooks'
import { codeApi } from '../api'
import { secondaryViews } from './index'

/** `codeview` item: ref is `<view>:<sessionId>`. Renders whatever view is registered under that id for the session. */
export function ViewTab({ tab }: TabViewProps) {
  const at = tab.ref.indexOf(':')
  const view = tab.ref.slice(0, at), id = tab.ref.slice(at + 1)
  const { data: s } = usePoll(() => codeApi.session(id), 3000, id)
  const v = secondaryViews.find((x) => x.id === view)
  if (!v) return <div className="stage-panel"><EmptyState title="This view isn't available" /></div>
  if (!s) return <div className="stage-panel"><Spinner label="Loading…" /></div>
  return <div className="wb-item" data-testid={`code-view-${view}`}><v.Component session={s} /></div>
}
