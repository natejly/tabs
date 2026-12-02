import type { StageItem } from '../lib/stage'
import { tabIcon, tabKindOf, useTabMeta } from '../lib/tabKinds'
import { Icon } from './icons'

/** A tab's glyph: the kind's own icon component when it has one (a coding session's provider logo), else the registry's icon name. */
export function TabIcon({ tab, size = 16 }: { tab: StageItem; size?: number }) {
  useTabMeta()
  const Custom = tabKindOf(tab.kind)?.Icon
  return Custom ? <Custom tab={tab} size={size} /> : <Icon name={tabIcon(tab)} size={size} />
}
