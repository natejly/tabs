import type { HostLoad } from '@boathouse/protocol'

/** The newest load each computer's daemon reported with a poll (host pressure, remote-devices-23). In memory: a restart just waits for the next poll. */
const loads = new Map<string, { at: number; load: HostLoad }>()
const num = (n: unknown, max: number): number => (typeof n === 'number' && Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : 0)

/** Clamp what a daemon sent (it is outside input) to a HostLoad; undefined when it is not one. */
export function cleanLoad(b: unknown): HostLoad | undefined {
  if (!b || typeof b !== 'object') return undefined
  const o = b as Record<string, unknown>
  const agents = Array.isArray(o.agents) ? o.agents.slice(0, 20).map((a) => ({ pid: Math.trunc(num((a as { pid?: unknown })?.pid, 4_194_304)), rssMb: num((a as { rssMb?: unknown })?.rssMb, 1e7), cpu: num((a as { cpu?: unknown })?.cpu, 1e5) })).filter((a) => a.pid > 1) : undefined
  return { memFreePct: num(o.memFreePct, 100), diskFreeGb: num(o.diskFreeGb, 1e7), cpuLoad: num(o.cpuLoad, 1e4), cores: Math.max(1, Math.trunc(num(o.cores, 4096))), ...(agents ? { agents } : {}) }
}
export const setMachineLoad = (machineId: string, raw: unknown, now = Date.now()): void => { const load = cleanLoad(raw); if (load) loads.set(machineId, { at: now, load }) }
export const machineLoad = (machineId: string): { at: number; load: HostLoad } | undefined => loads.get(machineId)
