import { askConfirm } from '../ui'
import { tabKindOf, tabTitle, type TabCloseEnv } from './tabKinds'
import { drivenBy, isDriven } from './drivenTabs'
import { stageDispatch, stageGet, type StageItem } from './stage'

const closing = new Set<string>() // a second close while the first still asks (rapid ⌘W) must not stack another dialog or run onClose twice

/** Close a Stage item the way every control does: its kind's canClose (default: a dirty item asks), then close, then its onClose. */
export async function closeItem(id: string, env: TabCloseEnv): Promise<void> {
  const item = stageGet().items.find((i) => i.id === id)
  if (!item || closing.has(id)) return
  closing.add(id)
  try { await closeNow(item, id, env) } finally { closing.delete(id) }
}

async function closeNow(item: StageItem, id: string, env: TabCloseEnv): Promise<void> {
  const kind = tabKindOf(item.kind)
  if (item.kind === 'web' && isDriven(id) && !(await askConfirm({ title: `Close "${tabTitle(item)}"?`, body: `${env.agents.find((a) => a.id === drivenBy(id))?.name ?? 'A Bot'} is using this tab.`, confirmLabel: 'Close tab', danger: true }))) return // an agent-used tab asks first
  const ok = kind?.canClose ? await kind.canClose(item, env) : item.dirty ? await askConfirm({ title: `Close "${tabTitle(item)}"?`, body: 'It has unsaved changes.', confirmLabel: 'Discard changes', danger: true }) : true
  if (!ok) return
  const fresh = stageGet().items.find((i) => i.id === id) ?? item
  stageDispatch({ t: 'close', id })
  await kind?.onClose?.(fresh, env)
}
