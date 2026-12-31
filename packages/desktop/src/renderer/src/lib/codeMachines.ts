import { CODE_LOCAL_MACHINE, type CodeMachine, type CodeRepo, type Platform } from '@tabs/protocol'

/** Pure rules for the coding environment picker (which computer a session runs on). */
export const platformLabel = (p: Platform | string): string => (p === 'darwin' ? 'Mac' : p === 'linux' ? 'Linux' : p === 'win32' ? 'Windows' : String(p))

/** Sent as the computer of a start: the server picks from the owner's ranked list (place.ts). */
export const AUTO_MACHINE = 'auto'

export interface EnvOption { value: string; label: string; disabled?: boolean; reason?: string }
/** One select row: "Name · Linux · online"; an offline or unable computer is disabled and says why. */
export function envOptions(ms: CodeMachine[]): EnvOption[] {
  return ms.map((m) => {
    const state = !m.online ? 'offline' : m.canRun ? 'online' : 'unavailable'
    const reason = m.canRun ? undefined : m.reason ?? (m.online ? 'Cannot run coding sessions' : 'Offline')
    return { value: m.id, label: `${m.label} · ${platformLabel(m.platform)} · ${state}${reason ? ` (${reason})` : ''}`, ...(m.canRun ? {} : { disabled: true, reason }) }
  })
}

/** The wanted computer if it can run a session, else the one this app runs on, else the server's default, else the first that can; with none able, the default (the picker shows it disabled). */
export function chooseMachine(ms: CodeMachine[], wanted: string | undefined, defaultId: string, here?: string): string {
  const ok = (id?: string) => (id && ms.find((m) => m.id === id)?.canRun ? id : undefined)
  return ok(wanted) ?? ok(here) ?? ok(defaultId) ?? ms.find((m) => m.canRun)?.id ?? defaultId
}

/** The computer that runs the server; its repos have no machineId. */
export const serverMachineId = (ms: CodeMachine[]): string | undefined => ms.find((m) => m.server)?.id

/** A repo's computer: no machineId (or the 'local' alias) means the server's own. */
export const repoMachine = (r: Pick<CodeRepo, 'machineId'>, ms: CodeMachine[]): string | undefined =>
  !r.machineId || r.machineId === CODE_LOCAL_MACHINE ? serverMachineId(ms) ?? CODE_LOCAL_MACHINE : r.machineId
export const reposOn = <R extends Pick<CodeRepo, 'machineId'>>(repos: R[], machineId: string | undefined, ms: CodeMachine[]): R[] => repos.filter((r) => repoMachine(r, ms) === machineId)

/** Projects a picker lists: archived ones leave it (their sessions stay), pinned ones come first, the rest keep their order. */
export const forPicker = <R extends Pick<CodeRepo, 'archived' | 'pinned'>>(repos: R[]): R[] => [...repos.filter((r) => !r.archived)].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))

/** The native OS folder dialog when the chosen computer is the one this app runs on (its own server's, or this app's paired id). Otherwise browse through the server. */
export const nativePicker = (remoteServer: boolean, m: Pick<CodeMachine, 'server' | 'id'> | undefined, here?: string): boolean => (!remoteServer && !!m?.server) || (!!here && m?.id === here)

/** The name to show for a session's computer: its own label, else a lookup, never a guessed "This Mac". */
export const machineName = (ms: CodeMachine[], id: string | undefined, label?: string): string | undefined => label ?? ms.find((m) => m.id === (id ?? serverMachineId(ms)))?.label
