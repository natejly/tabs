import type { AppRow } from '@boathouse/protocol'
import type { ComponentType } from 'react'
import { BackupView } from './BackupView'
import { ChromeView } from './ChromeView'
import { CodeAppView } from './CodeAppView'
import { GoogleAccounts } from './GoogleAccounts'
import { BriefingsView } from './BriefingsView'
import { MeetingsView } from './MeetingsView'
import { MessagesView } from './MessagesView'
import { VaultView } from './VaultView'

/** Per-app detail views, keyed by plugin id. AppDetail renders one above the generic tool list when present; other streams register theirs here. */
/** A view with `showWhenNotReady` also renders before the app is ready (e.g. a permissions fix-it card). */
export const appViews: Record<string, ComponentType<{ plugin: AppRow; onChanged(): void; reconnect?: string }> & { showWhenNotReady?: boolean }> = {
  vault: VaultView,
  imessage: MessagesView,
  google: GoogleAccounts,
  'claude-code': CodeAppView,
  meetings: MeetingsView,
  backup: BackupView,
  briefings: BriefingsView,
  chromectl: ChromeView,
}

/** Views that also render when the app is not ready (e.g. no account signed in yet, so the owner can add one). */
export const viewsWhenNotReady = new Set(['google', 'backup'])
