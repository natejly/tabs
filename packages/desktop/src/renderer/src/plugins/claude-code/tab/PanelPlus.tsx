import type { CodeSession } from '@boathouse/protocol'
import { Button, MenuTrigger, type MenuEntry } from '../../../ui'
import { useTabMeta } from '../../../lib/tabKinds'
import { usePanelEnv } from './panelEnv'
import { surfaceRows } from './surfaces'
import { t } from '../../../../../shared/i18n'

/** The "+" of a coding session's panel: every surface it can add, each with its letter, a greyed one with the reason under it (T3's right panel "+"). */
export function PanelPlus({ s, agents }: { s: CodeSession; agents: { id: string; label: string }[] }) {
  useTabMeta()
  const env = usePanelEnv(s, agents)
  const items: MenuEntry[] = surfaceRows(env).map((r) => ({ label: r.label, icon: r.icon, letter: r.letter, disabled: !!r.reason, desc: r.reason ?? undefined, onSelect: r.open }))
  return <MenuTrigger label={t('Add to the panel')} items={items} align="end">{(p) => <Button size="sm" variant="ghost" icon="plus" aria-label={t('Add to the panel')} tip="Add to the panel" data-testid="ct-plus" {...p} />}</MenuTrigger>
}
