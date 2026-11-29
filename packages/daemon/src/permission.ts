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
  const approved: Decision = authorizedBy === 'approval' ? { allow: true } : { allow: false, reason: "Sending a message needs your tap on its card; Act on its own doesn't cover it" }
  // Messages: reading is allowed unless local tools are off (the owner enabling the plugin is the consent); a send always needs a human-approved frame, even on 'always'.
  if (action === 'read-messages' || action === 'send-message' || action === 'read-desktop') {
    if (effectivePermission(s) === 'never') return { allow: false, reason: "Local commands are set to Never on this computer, so Bots can't use it. Change it in Settings > Approvals & privacy > Commands on this Mac" }
    return action === 'send-message' ? approved : { allow: true } // read-desktop: reads of the screen, same consent as reading messages
  }
  switch (effectivePermission(s)) {
    case 'always': return { allow: true }
    case 'ask':
      // 'skip' is the Bot's own Skip permissions (the owner's standing choice); it passes here but never for send-message above.
      return authorizedBy === 'approval' || authorizedBy === 'skip'
        ? { allow: true }
        : { allow: false, reason: "This computer's local commands setting is Ask every time, so this needs your tap. Set this chat to Act on its own, or set Settings > Approvals & privacy > Commands on this Mac to Always allow" }
    default: return { allow: false, reason: "Local commands are set to Never on this computer, so Bots can't use it. Change it in Settings > Approvals & privacy > Commands on this Mac" }
  }
}
