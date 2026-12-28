import { isLocalRun } from '@tabs/protocol'
import type { Machine } from '@tabs/protocol'

export type PlaceWhy = 'explicit' | 'preference' | 'auto' | 'local' | 'fallback'
export type RunMode = 'auto' | 'cloud' | 'local'

export interface PlaceIn {
  /** Every paired computer, with `online` set. */
  machines: Machine[]
  /** A machine the model named (already checked: paired and connected). Wins over everything. */
  explicit?: string
  /** The owner's specific machine for this Bot (or the global one). */
  pinned?: string | null
  /** The owner's Cloud / Local / Auto choice (Bot, else global). */
  mode: RunMode
  /** Where the owner is using Tabs for this turn; absent on unattended runs. */
  local?: Machine
  /** The machine with a Tabs app open (the server's own first, else the one seen last): what a `Local` choice means when nobody is at the keyboard. */
  lastApp?: Machine
  /** Why this call can only run on the owner's local computer (a Mac-only capability, a /Users path, or the owner said so). */
  needsLocal?: string
  /** The input carries a saved secret. */
  secrets: boolean
  canSecrets: (m: Machine) => boolean
}
export interface PlaceOut { machine: Machine; why: PlaceWhy; /** The machine the owner wanted that was not there. */ fallbackFrom?: Machine; /** The owner's words for what was wanted ("Cloud"), when that was a role and not a machine. */ wanted?: string }

const connected = (m: Machine | undefined): m is Machine => !!m && m.online === true

/** The cloud machine: the server's own (home) computer when it is connected, else the connected computer seen last that is not the local one. */
export function cloudOf(machines: Machine[], local?: Machine): Machine | undefined {
  return machines.find((m) => m.home && connected(m)) ?? machines.filter((m) => connected(m) && m.platform !== 'ios' && m.machineId !== local?.machineId).sort((a, b) => b.lastSeen - a.lastSeen)[0]
}

/**
 * Pure. Order: the model's own `machine`; a need only the local computer meets; the owner's pinned machine; the owner's Cloud/Local choice; Auto = cloud.
 * Something the owner wanted that is offline falls back to the other kind, flagged with `fallbackFrom` so the caller says so. A fallback never lands on a computer that may not
 * receive the input's secrets. Undefined when no computer is connected at all.
 */
export function resolvePlacement(i: PlaceIn): PlaceOut | undefined {
  const up = i.machines.filter((m) => connected(m) && m.platform !== 'ios')
  const byId = (id: string) => i.machines.find((m) => m.machineId === id)
  if (i.explicit) { const m = byId(i.explicit); if (connected(m)) return { machine: m, why: 'explicit' } }
  const cloud = cloudOf(i.machines, i.local)
  const local = connected(i.local) ? i.local : undefined
  if (i.needsLocal) {
    if (local) return { machine: local, why: 'local' }
    throw new Error(`This needs the computer where you use Tabs (${i.needsLocal}), and no such computer is connected right now.`)
  }
  const ok = (m: Machine | undefined): m is Machine => connected(m) && (!i.secrets || i.canSecrets(m))
  const fallback = (from: Machine, wanted?: string): PlaceOut | undefined => {
    const m = [cloud, local, ...up].find(ok)
    if (m) return { machine: m, why: 'fallback', fallbackFrom: from, ...(wanted ? { wanted } : {}) }
    if (up.length) throw new Error(`${wanted ?? from.label} is offline, and no other connected computer may use saved secrets.`)
    return undefined
  }
  if (i.pinned) {
    const m = byId(i.pinned)
    if (connected(m)) return { machine: m, why: 'preference' }
    return fallback(m ?? ({ machineId: i.pinned, label: 'an unpaired computer' } as Machine))
  }
  if (isLocalRun(i.mode)) {
    const m = local ?? (connected(i.lastApp) ? i.lastApp : undefined)
    if (m) return { machine: m, why: 'preference', wanted: 'Local' }
    return fallback({ machineId: '', label: 'The local computer' } as Machine, 'The local computer')
  }
  if (i.mode === 'cloud' && !cloud && up.length) return fallback({ machineId: '', label: 'The cloud computer' } as Machine, 'The cloud computer')
  const m = cloud ?? local ?? up[0]
  return m ? { machine: m, why: i.mode === 'cloud' ? 'preference' : 'auto', ...(i.mode === 'cloud' ? { wanted: 'Cloud' } : {}) } : undefined
}
