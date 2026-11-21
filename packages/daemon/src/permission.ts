import { PERMISSION_ORDER, type AuthorizedBy, type LocalAction, type LocalSettings, type PermissionLevel } from '@boathouse/protocol'

export type Decision = { allow: true } | { allow: false; reason: string }

export function effectivePermission(s: LocalSettings): PermissionLevel {
  const p = s.localToolPermission
  const c = s.localToolPermissionCeiling
  if (!c) return p
  return PERMISSION_ORDER[c] < PERMISSION_ORDER[p] ? c : p
}

/** Pure. `ask` only passes when a human approved this exact request. The four file/shell actions are "global". */
export function decide(action: LocalAction, authorizedBy: AuthorizedBy | undefined, s: LocalSettings): Decision {
  const approved: Decision = authorizedBy === 'approval' ? { allow: true } : { allow: false, reason: "That action was not approved on the user's computer" }
  // Messages: reading is allowed unless local tools are off (the owner enabling the plugin is the consent); a send always needs a human-approved frame, even on 'always'.
  if (action === 'read-messages' || action === 'send-message') {
    if (effectivePermission(s) === 'never') return { allow: false, reason: "Local tool use is disabled on the user's computer" }
    return action === 'read-messages' ? { allow: true } : approved
  }
  switch (effectivePermission(s)) {
    case 'always': return { allow: true }
    case 'ask':
      return authorizedBy === 'approval'
        ? { allow: true }
        : { allow: false, reason: "That action was not approved on the user's computer" }
    default: return { allow: false, reason: "Local tool use is disabled on the user's computer" }
  }
}
