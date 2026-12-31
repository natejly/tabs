import os from 'node:os'
import { activeProfile, choosePlacement, DEFAULT_PLACEMENT, PLACEMENT_LIMITS, placementProblem, type CodeEngineId, type CodeMachine, type CodePlacement, type CodeRepo, type PlacementCandidate } from '@tabs/protocol'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyCli, denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { machineLoad } from '../../machineload.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError } from '../../util.js'
import { isServerMachine, listCodeMachines } from './machines.js'
import { mem } from './memory.js'
import { engineView } from './ownerstart.js'
import { peerById, peerForMachine, peerSessions, relayJson } from './peers.js'
import { repoMachine } from './repos.js'
import type { StartEnginesRes } from './startengines.js'
import { config, sessions } from './store.js'

/**
 * The computer a new coding session runs on when nobody named one: the owner's ranked list, with a limit for each, in the load profile that applies now (protocol codePlacement.ts).
 * It picks among the computers that have the project (the same name). A computer somebody named is never overruled.
 */
const KEY = 'claude_code.placement'
const LOAD_STALE = 90_000
/** Tells the start box and delegate_task to choose here even with the owner's switch off. */
export const AUTO_MACHINE = 'auto'
export const ALL_FULL = 'Every computer that has this project is at its session limit. Pick a computer to start there anyway, or wait for a session to finish.'

/** A linked server is listed as `peer:<id>` until it has told its own computer id, then under that. A rule saved under either one is about the same computer. */
function currentIds(ctx: Ctx, p: CodePlacement): CodePlacement {
  const { machines } = listCodeMachines(ctx)
  const now = (id: string): string => { const peer = peerForMachine(ctx, id); return (peer && machines.find((m) => m.peerId === peer.id)?.id) ?? id }
  return { ...p, profiles: p.profiles.map((x) => ({ ...x, computers: x.computers.map((c) => ({ ...c, id: now(c.id) })).filter((c, i, l) => l.findIndex((y) => y.id === c.id) === i) })) }
}

export function placement(ctx: Ctx): CodePlacement {
  try { const v = kvGet(ctx.db, KEY); if (v) return currentIds(ctx, JSON.parse(v) as CodePlacement) } catch { /* unreadable: the default */ }
  // Settings from before the ranked list: preferred computers first, manual ones never.
  const s = ctx.settings.get(), rank = { prefer: 0, normal: 1, less: 2, manual: 3 }
  const computers = Object.entries(s.loadWeights).sort((a, b) => rank[a[1]] - rank[b[1]]).map(([id, w]) => ({ id, ...(w === 'manual' ? { never: true as const } : {}) }))
  return currentIds(ctx, { ...DEFAULT_PLACEMENT, on: s.loadBalancing, profiles: [{ ...DEFAULT_PLACEMENT.profiles[0]!, ...(s.loadBalancing ? { pick: 'spread' as const } : {}), computers }] })
}

const coming = new CtxWeakMap<Map<string, number>>() // starts on their way: not a session anywhere yet
const comingOf = (ctx: Ctx): Map<string, number> => coming.get(ctx) ?? (coming.set(ctx, new Map()), coming.get(ctx)!)
function hold(ctx: Ctx, id: string): () => void {
  const m = comingOf(ctx)
  m.set(id, (m.get(id) ?? 0) + 1)
  let held = true
  return () => { if (held) { held = false; const n = (m.get(id) ?? 1) - 1; if (n > 0) m.set(id, n); else m.delete(id) } }
}

const WORKING = new Set(['running', 'waiting', 'queued'])
/** Sessions at work on each computer, its own server's included. */
async function running(ctx: Ctx, machines: CodeMachine[]): Promise<Map<string, number>> {
  const n = new Map<string, number>(), add = (id: string | undefined): void => { if (id) n.set(id, (n.get(id) ?? 0) + 1) }
  const server = machines.find((m) => m.server)?.id
  for (const s of sessions(ctx).list()) if (WORKING.has(s.state) && !s.discardedAt) add(isServerMachine(ctx, s.machineId) ? server : s.machineId)
  for (const s of await peerSessions(ctx).catch(() => [])) if (WORKING.has(s.state)) add(machines.find((m) => m.peerId === s.peer?.id)?.id)
  return n
}

/** This server's own reading; also what it tells a linked server that asks. */
export const loadHere = (): NonNullable<PlacementCandidate['load']> => ({ cpu: os.loadavg()[0]! / Math.max(1, os.cpus().length), memFreePct: mem.level() })
/** `undefined`: not known. `null`: the computer did not answer, so nothing is sent there. */
async function loadOf(ctx: Ctx, m: CodeMachine): Promise<PlacementCandidate['load'] | null> {
  if (m.server) return loadHere()
  const peer = m.peerId ? peerById(ctx, m.peerId) : undefined
  if (peer) {
    const r = await relayJson(ctx, peer, 'GET', '/api/claude-code/machines', undefined, 3000)
    if (!r.ok) return null
    const l = (r.body as { machines?: CodeMachine[] } | null)?.machines?.find((x) => x.server)?.load
    return l && Number.isFinite(l.cpu) && Number.isFinite(l.memFreePct) ? l : undefined // an older server does not say
  }
  const d = machineLoad(m.id)
  return d && Date.now() - d.at <= LOAD_STALE ? { cpu: d.load.cpuLoad / Math.max(1, d.load.cores), memFreePct: d.load.memFreePct } : undefined
}

/** Only a plain "not ready" counts: a computer that cannot say is tried, and its own start gives the reason. */
async function readyOn(ctx: Ctx, m: CodeMachine, engine: CodeEngineId | undefined): Promise<boolean> {
  if (!engine) return true
  if (m.server) return (await engineView(ctx, engine)).ready
  const peer = m.peerId ? peerById(ctx, m.peerId) : undefined
  if (!peer) return true
  const r = await relayJson(ctx, peer, 'GET', '/api/claude-code/start-engines', undefined, 6000)
  return (r.ok ? (r.body as Partial<StartEnginesRes> | null)?.engines?.find((e) => e.id === engine)?.ready : undefined) !== false
}

export interface Placed { repo: CodeRepo; machine: CodeMachine; /** The start is over (or failed): it counts as a session now, or not at all. */ release(): void }
/**
 * The project's copy to use, or undefined when there is no choice to make (switched off, not a git project, or no computer may be used by itself).
 * `worktree`: the start needs one, which a computer without its own Tabs server cannot make. `peers`: the caller can start on a linked server. `force`: asked for by name ("auto"). `engine`: one that says it is not ready there is passed over.
 */
export async function place(ctx: Ctx, repo: CodeRepo, o: { worktree: boolean; peers: boolean; force?: boolean; engine?: CodeEngineId }): Promise<Placed | undefined> {
  const p = placement(ctx)
  if ((!p.on && !o.force) || repo.vcs === 'none') return undefined
  const { machines } = listCodeMachines(ctx)
  const found = new Map<string, { repo: CodeRepo; machine: CodeMachine }>()
  for (const r of config(ctx).repos) {
    if (r.vcs === 'none' || r.archived || r.label.toLowerCase() !== repo.label.toLowerCase()) continue
    const at = repoMachine(r), peer = peerForMachine(ctx, at)
    const m = machines.find((x) => (peer ? x.peerId === peer.id : x.id === at || (x.server && isServerMachine(ctx, at))))
    if (!m?.canRun || (m.peerId ? !o.peers : !m.server && o.worktree)) continue
    if (!found.has(m.id) || r.id === repo.id) found.set(m.id, { repo: r, machine: m })
  }
  if (!found.size) return undefined
  const [n, loads] = await Promise.all([running(ctx, machines), Promise.all([...found.values()].map(async (x) => { const [l, ok] = await Promise.all([loadOf(ctx, x.machine), readyOn(ctx, x.machine, o.engine)]); return [x.machine.id, ok ? l : null] as const }))])
  // No await from here to the hold: starts made together must each see the one before.
  const now = comingOf(ctx), cands = loads.filter(([, l]) => l !== null).map(([id, l]) => ({ id, running: (n.get(id) ?? 0) + (now.get(id) ?? 0), ...(l ? { load: l } : {}) }))
  const hit = choosePlacement(activeProfile(p, new Date()), cands)
  if (hit.full) throw new HttpError(409, ALL_FULL)
  if (!hit.id) return undefined
  return { ...found.get(hit.id)!, release: hold(ctx, hit.id) }
}

const Computer = z.object({ id: z.string().min(1).max(200), max: z.number().int().min(1).max(PLACEMENT_LIMITS.max).optional(), never: z.literal(true).optional() }).strict()
const Profile = z.object({
  id: z.string().min(1).max(60), name: z.string().trim().min(1).max(60), pick: z.enum(['order', 'spread']), computers: z.array(Computer).max(PLACEMENT_LIMITS.computers),
  hours: z.object({ days: z.array(z.number().int().min(0).max(6)).max(7), from: z.string().max(5), to: z.string().max(5) }).strict().optional(),
}).strict()
const Body = z.object({ on: z.boolean(), active: z.string().min(1).max(60), profiles: z.array(Profile).min(1).max(PLACEMENT_LIMITS.profiles) }).strict()

export function placementRoutes(app: Hono, ctx: Ctx): void {
  const view = async () => {
    const p = placement(ctx), { machines } = listCodeMachines(ctx), n = await running(ctx, machines)
    return { placement: p, activeId: activeProfile(p, new Date()).id, running: Object.fromEntries(machines.map((m) => [m.id, (n.get(m.id) ?? 0) + (comingOf(ctx).get(m.id) ?? 0)])) }
  }
  app.get('/api/claude-code/placement', async (c) => denyNonOwner(c) ?? c.json(await view()))
  app.put('/api/claude-code/placement', async (c) => {
    const no = denyNonOwner(c) ?? denyCli(c); if (no) return no
    const b = Body.safeParse(await c.req.json().catch(() => null))
    if (!b.success) throw new HttpError(400, b.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
    const why = placementProblem(b.data)
    if (why) throw new HttpError(400, why)
    kvSet(ctx.db, KEY, JSON.stringify(b.data))
    ctx.audit.log('code_placement', undefined, { on: b.data.on, active: b.data.active, profiles: b.data.profiles.length })
    return c.json(await view())
  })
}
