import { PERMISSION_ORDER, type AuthorizedBy, type LocalAction, type LocalSettings, type PermissionLevel } from '@grokbot/protocol'

export type Decision = { allow: true } | { allow: false; reason: string }

export function effectivePermission(s: LocalSettings): PermissionLevel {
  const p = s.localToolPermission
  const c = s.localToolPermissionCeiling
  if (!c) return p
  return PERMISSION_ORDER[c] < PERMISSION_ORDER[p] ? c : p
}

/** Pure. `ask` only passes when a human approved this exact request. All four actions are "global". */
export function decide(_action: LocalAction, authorizedBy: AuthorizedBy | undefined, s: LocalSettings): Decision {
  switch (effectivePermission(s)) {
    case 'always': return { allow: true }
    case 'ask':
      return authorizedBy === 'approval'
        ? { allow: true }
        : { allow: false, reason: "That action was not approved on the user's computer" }
    default: return { allow: false, reason: "Local tool use is disabled on the user's computer" }
  }
}
