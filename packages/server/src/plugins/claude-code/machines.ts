import os from 'node:os'
import { CODE_LOCAL_MACHINE, type CodeMachine, type CodeMachinesRes, type Platform } from '@boathouse/protocol'
import { machineCanSpawn, SPAWN_UNSUPPORTED } from '../../bridge.js'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { HttpError, uid } from '../../util.js'

const LAST = 'claude_code.last_machine'
const REMOTE_MS = 20_000
export const OFFLINE_REASON = (label: string): string => `${label} is offline`

/** The computer that runs the server: no id, 'local', or the paired home machine (its daemon dials in over loopback). */
export const isServerMachine = (ctx: Ctx, id: string | undefined | null): boolean => !id || id === CODE_LOCAL_MACHINE || ctx.bridge.isHome(id)

/** Paired computers plus (when no home daemon stands for the server) the server itself. */
export function listCodeMachines(ctx: Ctx): CodeMachinesRes {
  const rows: CodeMachine[] = ctx.bridge.listMachines().map((m) => {
    const server = m.home === true
    const online = m.online === true
    const canRun = online && (server || machineCanSpawn(m))
    return { id: m.machineId, label: m.label, platform: m.platform, online, server, canRun, ...(canRun ? {} : { reason: !online ? OFFLINE_REASON(m.label) : SPAWN_UNSUPPORTED }) }
  })
  if (!rows.some((r) => r.server)) rows.unshift({ id: CODE_LOCAL_MACHINE, label: os.hostname(), platform: process.platform as Platform, online: true, server: true, canRun: true })
  rows.sort((a, b) => Number(b.server) - Number(a.server) || a.label.localeCompare(b.label))
  const last = kvGet(ctx.db, LAST)
  const defaultId = rows.find((r) => r.id === last && r.canRun)?.id ?? rows.find((r) => r.server)!.id
  return { machines: rows, defaultId }
}

/** The id sessions store: the server's own is always the same value, whichever way it was named. */
export const serverMachineId = (ctx: Ctx): string => listCodeMachines(ctx).machines.find((m) => m.server)!.id

export function machineLabel(ctx: Ctx, id: string | undefined | null): string {
  const { machines } = listCodeMachines(ctx)
  return (machines.find((m) => m.id === id) ?? (isServerMachine(ctx, id) ? machines.find((m) => m.server) : undefined))?.label ?? 'an unpaired computer'
}

/** For `pub`: a stored record's computer as id and current name (an old record, with none, is the server's own). */
export const machineView = (ctx: Ctx) => (id?: string): { id: string; label: string } => ({ id: id || serverMachineId(ctx), label: machineLabel(ctx, id) })

export const setLastMachine = (ctx: Ctx, id: string): void => kvSet(ctx.db, LAST, id)

/** The computer a start means: `requested`, else the last one used, else the server's own. A named computer that cannot run it refuses in plain words. */
export function resolveMachine(ctx: Ctx, requested?: string): CodeMachine {
  const { machines, defaultId } = listCodeMachines(ctx)
  const want = requested?.trim()
  const hit = machines.find((m) => m.id === (want || defaultId)) ?? (want && isServerMachine(ctx, want) ? machines.find((m) => m.server) : undefined)
  if (!hit) throw new HttpError(409, 'That computer is not paired with this server.')
  if (!hit.canRun) {
    if (want) throw new HttpError(409, hit.reason ?? `${hit.label} cannot run coding sessions.`)
    return machines.find((m) => m.server)! // the remembered one went away: never fail because of a stale default
  }
  return hit
}

/** Run a short shell command on a paired computer (never the server) and return its stdout. Throws with the daemon's plain reason when it refuses. */
export async function remoteExec(ctx: Ctx, machineId: string, command: string, cwd?: string): Promise<{ stdout: string; exitCode: number | null }> {
  let stdout = ''
  const r = await ctx.bridge.request(
    { type: 'exec', requestId: uid(), kind: 'shell', command, ...(cwd ? { cwd } : {}), timeoutSec: 15, authorizedBy: 'approval' },
    { machineId, timeoutMs: REMOTE_MS, onFrame: (f) => { if (f.type === 'client' && f.stream === 'stdout') stdout += f.chunk } },
  )
  if (r.type === 'refused') throw new HttpError(409, r.reason)
  if (r.type !== 'control') throw new HttpError(503, 'Unexpected answer from that computer')
  return { stdout, exitCode: r.exitCode ?? null }
}
export const shq = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`
