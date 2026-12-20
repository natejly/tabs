import type { CodeSession } from '@boathouse/protocol'
import { Button, MenuTrigger, type MenuEntry } from '../../../ui'
import { useApp } from '../../../context'
import { openItem, stageGet } from '../../../lib/stage'
import { tabKindOf, useTabMeta } from '../../../lib/tabKinds'
import { openView } from './CodeSessionTab'
import { openSubagentTab } from './subagentTab'
import { surfaceRows, panelSurfaces, type SurfaceEnv } from './surfaces'
import { t } from '../../../../../shared/i18n'

/** The "+" of a coding session's panel: every surface it can add, a greyed one with the reason under it (T3's right panel "+"). */
export function PanelPlus({ s, agents }: { s: CodeSession; agents: { id: string; label: string }[] }) {
  const { devMode } = useApp()
  useTabMeta()
  const botId = stageGet().items.find((i) => i.kind === 'code' && i.ref === s.id)?.botId ?? s.agentId
  const env: SurfaceEnv = { session: s, devMode, agents, hasKind: (k) => !!tabKindOf(k), openView: (v) => openView(s, v, v === 'pr' ? 'Pull request' : v[0]!.toUpperCase() + v.slice(1)), openSub: (id, label) => openSubagentTab(s, { id, label }), openKind: (kind, ref, title) => openItem({ kind, ref, botId, title }, { beside: true }) }
  const rows = surfaceRows(env)
  const items: MenuEntry[] = panelSurfaces().map((p, i) => ({ label: p.label, icon: p.icon, disabled: !!rows[i]!.reason, desc: rows[i]!.reason ?? undefined, onSelect: () => p.open(env) }))
  return <MenuTrigger label={t('Add to the panel')} items={items} align="end">{(p) => <Button size="sm" variant="ghost" icon="plus" aria-label={t('Add to the panel')} tip="Add to the panel" data-testid="ct-plus" {...p} />}</MenuTrigger>
}
