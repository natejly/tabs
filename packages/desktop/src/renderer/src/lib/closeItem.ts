import { askConfirm } from '../ui'
import { tabKindOf, tabTitle, type TabCloseEnv } from './tabKinds'
import { stageDispatch, stageGet } from './stage'

/** Close a Stage item the way every control does: its kind's canClose (default: a dirty item asks), then close, then its onClose. */
export async function closeItem(id: string, env: TabCloseEnv): Promise<void> {
  const item = stageGet().items.find((i) => i.id === id)
  if (!item) return
  const kind = tabKindOf(item.kind)
  const ok = kind?.canClose ? await kind.canClose(item, env) : item.dirty ? await askConfirm({ title: `Close "${tabTitle(item)}"?`, body: 'It has unsaved changes.', confirmLabel: 'Discard changes', danger: true }) : true
  if (!ok) return
  const fresh = stageGet().items.find((i) => i.id === id) ?? item
  stageDispatch({ t: 'close', id })
  await kind?.onClose?.(fresh, env)
}
