import os from 'node:os'
import type { CodeRepo, HostLoad, LoadWeight } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { machineLoad } from '../../machineload.js'
import { isServerMachine, listCodeMachines } from './machines.js'
import { mem } from './memory.js'
import { repoMachine } from './repos.js'
import { config } from './store.js'

/** Load balancing (T3 remote-devices-21): off by default. A new coding session that names no computer goes to the connected computer with the most free CPU and memory that has the same project (same name). Unverified against real computers. */
export const BAL = { staleMs: 90_000, cpuMax: 0.95, memMinPct: 5 }
const MULT: Record<LoadWeight, number> = { prefer: 2, normal: 1, less: 0.5, manual: 0 }

export interface Cand { id: string; weight: LoadWeight; load?: { cpu: number; memFreePct: number }; at?: number }

/** Pure. Free CPU times free memory times the weight; undefined when nothing qualifies. Manual-only, overloaded and stale-sample computers never win. */
export function pickFreest(c: Cand[], now: number): string | undefined {
  let best: { id: string; score: number } | undefined
  for (const x of c) {
    if (x.weight === 'manual' || !x.load || now - (x.at ?? 0) > BAL.staleMs) continue
    if (x.load.cpu >= BAL.cpuMax || x.load.memFreePct <= BAL.memMinPct) continue
    const score = (1 - x.load.cpu) * (x.load.memFreePct / 100) * MULT[x.weight]
    if (!best || score > best.score) best = { id: x.id, score }
  }
  return best?.id
}

const perCore = (l: HostLoad): { cpu: number; memFreePct: number } => ({ cpu: l.cpuLoad / Math.max(1, l.cores), memFreePct: l.memFreePct })

/** The server's own reading (no daemon needed), a daemon's last report for any other computer. */
function readingOf(machineId: string, server: boolean, now: number): Pick<Cand, 'load' | 'at'> {
  if (server) return { load: { cpu: os.loadavg()[0]! / Math.max(1, os.cpus().length), memFreePct: mem.level() }, at: now }
  const l = machineLoad(machineId)
  return l ? { load: perCore(l.load), at: l.at } : {}
}

/** The project's copy on the freest computer, with that computer's id; undefined = no choice to make (off, one computer has it, or nothing qualifies). `force`: an agent asked for Auto, so the owner's switch is not needed. */
export function balanced(ctx: Ctx, repo: CodeRepo, now = Date.now(), force = false): { repo: CodeRepo; machineId: string } | undefined {
  const s = ctx.settings.get()
  if (!s.loadBalancing && !force) return undefined
  if (repo.vcs === 'none') return undefined
  const { machines } = listCodeMachines(ctx)
  const copies = config(ctx).repos.filter((r) => r.label.toLowerCase() === repo.label.toLowerCase() && r.vcs !== 'none' && !r.archived)
  const cands: (Cand & { repo: CodeRepo })[] = []
  for (const r of copies) {
    const m = machines.find((x) => x.id === repoMachine(r) || (isServerMachine(ctx, repoMachine(r)) && x.server))
    if (!m || !m.online || !m.canRun || m.id.startsWith('peer:') || cands.some((c) => c.id === m.id)) continue
    cands.push({ id: m.id, repo: r, weight: s.loadWeights[m.id] ?? 'normal', ...readingOf(m.id, m.server, now) })
  }
  if (cands.length < 2) return undefined
  const hit = cands.find((c) => c.id === pickFreest(cands, now))
  return hit ? { repo: hit.repo, machineId: hit.id } : undefined
}
