import { PERMISSION_ORDER } from '@boathouse/protocol'
import type { CommandsSetting, Machine, PermissionLevel } from '@boathouse/protocol'

/** The lower of two levels (never < ask < always). */
export const lowest = (a: PermissionLevel, b?: PermissionLevel): PermissionLevel => (b && PERMISSION_ORDER[b] < PERMISSION_ORDER[a] ? b : a)

/**
 * The computer a machine's `match` follows: the home machine follows the paired computer (a Mac before anything else, then the one seen last),
 * every other machine follows home. Phones are never followed. Undefined when there is nobody else.
 */
export function matchTarget(m: Machine, all: Machine[]): Machine | undefined {
  const others = all.filter((o) => o.machineId !== m.machineId && o.platform !== 'ios')
  if (!m.home) return others.find((o) => o.home)
  return others.filter((o) => !o.home).sort((a, b) => Number((b.platform ?? 'darwin') === 'darwin') - Number((a.platform ?? 'darwin') === 'darwin') || b.lastSeen - a.lastSeen)[0]
}

export interface Resolved {
  /** What the owner chose (or the default). */
  setting: CommandsSetting
  /** What the server asks the daemon to apply; null = nothing, it uses its own setting. */
  asked: PermissionLevel | null
  /** What applies after the computer's own ceiling. Equals the daemon's own level when nothing is asked. */
  level: PermissionLevel
  /** The computer `match` follows, when there is one. */
  follows?: Machine
  /** The computer's own ceiling lowered what was asked. */
  capped?: boolean
}

/** The default is `match` on the home machine (so a server on another computer follows the Mac the owner works on) and `own` everywhere else. */
export const defaultSetting = (m: Machine): CommandsSetting => (m.home ? 'match' : 'own')

/**
 * Pure. `stored` is the owner's choice for a machine, if any. `match` copies the followed computer's chosen level, or its own reported level when it chose none (one hop,
 * never a chain, so two computers that match each other cannot loop). A followed computer that is offline counts at most as `ask`: a stale `always` is never copied.
 * The result never exceeds the machine's own ceiling.
 */
export function resolveCommands(m: Machine, all: Machine[], stored: (id: string) => CommandsSetting | undefined, connected: (m: Machine) => boolean = (x) => x.online === true): Resolved {
  const setting = stored(m.machineId) ?? defaultSetting(m)
  let asked: PermissionLevel | null = null
  let follows: Machine | undefined
  if (setting === 'match') {
    follows = matchTarget(m, all)
    if (follows) {
      const theirs = stored(follows.machineId)
      const level = theirs && theirs !== 'match' && theirs !== 'own' ? theirs : follows.localToolPermission
      asked = connected(follows) ? level : lowest(level, 'ask')
    }
  } else if (setting !== 'own') asked = setting
  const own = m.localToolPermission
  const level = asked === null ? own : lowest(asked, m.localToolPermissionCeiling)
  return { setting, asked, level, ...(follows ? { follows } : {}), ...(asked !== null && level !== asked ? { capped: true } : {}) }
}
