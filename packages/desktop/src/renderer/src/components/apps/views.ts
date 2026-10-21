import type { AppRow } from '@grokbot/protocol'
import type { ComponentType } from 'react'
import { GoogleAccounts } from './GoogleAccounts'
import { VaultView } from './VaultView'

/** Per-app detail views, keyed by plugin id. AppDetail renders one above the generic tool list when present; other streams register theirs here. */
export const appViews: Record<string, ComponentType<{ plugin: AppRow; onChanged(): void }>> = {
  vault: VaultView,
  google: GoogleAccounts,
}

/** Views that also render when the app is not ready (e.g. no account signed in yet, so the owner can add one). */
export const viewsWhenNotReady = new Set(['google'])
