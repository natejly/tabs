import { PERMISSION_ORDER, SETTINGS_PATHS, type AuthorizedBy, type LocalAction, type LocalSettings, type PermissionLevel } from '@boathouse/protocol'

/** What the server told this daemon: the level the owner chose for this computer (null = use its own setting) and the owner's name for it. Memory only, never written to settings.json. */
export interface Remote { permission: PermissionLevel | null; name?: string }

/** The chosen level replaces `localToolPermission`; the ceiling in settings.json still caps it (effectivePermission takes the lower), so a remote choice can never exceed it. */
export function applyRemote<S extends LocalSettings>(s: S, r: Remote | undefined): S & { machineName?: string } {
  return { ...s, ...(r?.permission ? { localToolPermission: r.permission } : {}), ...(r?.name ? { machineName: r.name } : {}) }
}

export type Decision = { allow: true } | { allow: false; reason: string }

export function effectivePermission(s: LocalSettings): PermissionLevel {
  const p = s.localToolPermission
  const c = s.localToolPermissionCeiling
  if (!c) return p
  return PERMISSION_ORDER[c] < PERMISSION_ORDER[p] ? c : p
}

/** Pure. `ask` only passes when a human approved this exact request. The four file/shell actions are "global". */
export function decide(action: LocalAction, authorizedBy: AuthorizedBy | undefined, s: LocalSettings & { machineName?: string }): Decision {
  const who = s.machineName || 'this computer'
  const where = `${SETTINGS_PATHS.devices} (the Commands choice on ${who})`
  const approved: Decision = authorizedBy === 'approval' ? { allow: true } : { allow: false, reason: "Sending a message needs your tap on its card; Act on its own doesn't cover it" }
  // Messages: reading is allowed unless local tools are off (the owner enabling the plugin is the consent); a send always needs a human-approved frame, even on 'always'.
  if (action === 'read-messages' || action === 'send-message' || action === 'read-desktop') {
    if (effectivePermission(s) === 'never') return { allow: false, reason: `Commands on ${who} is set to Never, so Bots can't use it. Change it in ${where}` }
    return action === 'send-message' ? approved : { allow: true } // read-desktop: reads of the screen, same consent as reading messages
  }
  switch (effectivePermission(s)) {
    case 'always': return { allow: true }
    case 'ask':
      // 'skip' is the Bot's own Skip permissions (the owner's standing choice); it passes here but never for send-message above.
      return authorizedBy === 'approval' || authorizedBy === 'skip'
        ? { allow: true }
        : { allow: false, reason: `Commands on ${who} is set to Ask every time, so this needs your tap. Set this chat to Act on its own, or set it to Always allow in ${where}` }
    default: return { allow: false, reason: `Commands on ${who} is set to Never, so Bots can't use it. Change it in ${where}` }
  }
}
