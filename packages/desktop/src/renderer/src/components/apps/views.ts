import type { AppRow } from '@grokbot/protocol'
import type { ComponentType } from 'react'
import { VaultView } from './VaultView'

/** Per-app detail views, keyed by plugin id. AppDetail renders one above the generic tool list when present; other streams register theirs here. */
export const appViews: Record<string, ComponentType<{ plugin: AppRow }>> = {
  vault: VaultView,
}
