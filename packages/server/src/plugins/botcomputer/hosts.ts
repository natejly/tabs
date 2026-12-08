import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { listCodeMachines } from '../claude-code/machines.js'

export interface HostChoice { id: string; label: string; online: boolean; server: boolean; alwaysOn: boolean; /** Can host Bot computers today. */ canHost: boolean; reason?: string }
const KEY = 'botcomputer.alwaysOn'
const marked = (ctx: Ctx): string[] => { try { return JSON.parse(kvGet(ctx.db, KEY) ?? '[]') as string[] } catch { return [] } }
export function setAlwaysOn(ctx: Ctx, machineId: string, on: boolean): void {
  const cur = new Set(marked(ctx))
  if (on) cur.add(machineId); else cur.delete(machineId)
  kvSet(ctx.db, KEY, JSON.stringify([...cur]))
}

/** The linked computers a Bot's computer can live on, named as the owner named them. Those the owner marked always-on come first. */
export function hostChoices(ctx: Ctx): { hosts: HostChoice[]; defaultId: string } {
  const on = new Set(marked(ctx))
  const { machines } = listCodeMachines(ctx)
  const hosts: HostChoice[] = machines.map((m) => ({
    id: m.id, label: m.label, online: m.online, server: m.server, alwaysOn: on.has(m.id),
    // A Bot's folder, processes and sandbox are made by a Tabs server: this one, or a linked one (which must have agreed to host; see remote.ts).
    canHost: m.server || !!(m as { peerId?: string }).peerId, ...(m.server || (m as { peerId?: string }).peerId ? {} : { reason: `${m.label} is a daemon, not a Tabs server, so it cannot host a Bot's computer` }),
  }))
  hosts.sort((a, b) => Number(b.alwaysOn) - Number(a.alwaysOn) || Number(b.server) - Number(a.server) || a.label.localeCompare(b.label))
  const def = hosts.find((h) => h.alwaysOn && h.canHost) ?? hosts.find((h) => h.server) ?? hosts[0]!
  return { hosts, defaultId: def.id }
}
export const hostLabel = (ctx: Ctx, id: string | undefined): string => { const { hosts, defaultId } = hostChoices(ctx); return (hosts.find((h) => h.id === (id ?? defaultId)) ?? hosts[0]!).label }
