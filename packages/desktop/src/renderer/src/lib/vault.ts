// Vault helpers moved to plugins/vault/lib (P3d). approvalOf stays here: it decides which approval buttons show, which is kernel gate UI.
import type { EntryBody } from '@boathouse/protocol'

export const approvalOf = (a: Extract<EntryBody, { kind: 'approval' }>) => ({
  touchid: a.strength === 'touchid',
  /** Only a card the server marked grantable offers "Always allow" (it grants the tool to the Bot); never Touch ID, vault or a remember card. */
  canAlways: !!a.grant && !a.vault && a.strength !== 'touchid' && !a.remember,
  /** A tool's own "remember" button (e.g. "Always allow example.com"), shown instead of the generic Always allow. */
  remember: a.strength === 'touchid' || a.vault ? undefined : a.remember,
  request: a.vault?.request,
})

export * from '../plugins/vault/lib'
