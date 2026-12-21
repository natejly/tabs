import type { WorkflowRun, WorkflowRunRow, WorkflowRunView, WorkflowServer } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { instanceName } from '../../instance.js'
import { HttpError } from '../../util.js'
import { listPeerRows, peerById, peerView, relayJson } from '../claude-code/peers.js'

// The Workflows page's server select (C9): this server, each linked computer this server knows, and all of them merged.
// A linked server is reached with its own link token; only runs and their answers cross, never definitions, files or the store.

export const THIS = 'this'
export const ALL = 'all'

export function servers(ctx: Ctx): WorkflowServer[] {
  return [{ id: THIS, label: 'This server', online: true, self: true }, ...listPeerRows(ctx).map((p) => ({ id: p.id, label: p.name, online: peerView(ctx, p).online }))]
}

const label = (ctx: Ctx, id: string): string => servers(ctx).find((s) => s.id === id)?.label ?? id
const peerOr404 = (ctx: Ctx, id: string) => peerById(ctx, id) ?? (() => { throw new HttpError(404, 'No such linked server') })()
const ALLOWED = [400, 401, 403, 404, 409, 413, 429] as const
const fail = (message: string, status: number): never => { throw new HttpError(((ALLOWED as readonly number[]).includes(status) ? status : 503) as (typeof ALLOWED)[number] | 503, message) } // what the linked server said, else "unavailable"

/** Runs of `server` (`this`, a linked server's id, or `all`), each row labelled with its computer. A linked server that does not answer is listed in `errors`, never fatal. */
export async function runsOf(ctx: Ctx, server: string, local: () => WorkflowRun[], path: string): Promise<{ runs: WorkflowRunRow[]; errors: { server: string; label: string; message: string }[] }> {
  const errors: { server: string; label: string; message: string }[] = []
  const here = instanceName(ctx.settings.get().instanceName) // rows say which computer, by its own name
  const mine = (): WorkflowRunRow[] => local().map((r) => ({ ...r, server: { id: THIS, label: here } }))
  if (server === THIS) return { runs: mine(), errors }
  const ids = server === ALL ? listPeerRows(ctx).map((p) => p.id) : [peerOr404(ctx, server).id]
  const got = await Promise.all(ids.map(async (id) => {
    const r = await relayJson(ctx, peerOr404(ctx, id), 'GET', path, undefined, 8000)
    if (!r.ok || !Array.isArray(r.body)) { errors.push({ server: id, label: label(ctx, id), message: r.message }); return [] as WorkflowRunRow[] }
    return (r.body as WorkflowRun[]).map((x) => ({ ...x, server: { id, label: label(ctx, id) } }))
  }))
  const runs = [...(server === ALL ? mine() : []), ...got.flat()].sort((a, b) => b.startedAt - a.startedAt)
  return { runs, errors }
}

/** One run of a linked server, or an answer, resume or cancel for it: the same routes, through that server's link. */
export async function relayRun(ctx: Ctx, peer: string, method: 'GET' | 'POST', path: string, body?: unknown): Promise<WorkflowRunView | WorkflowRun> {
  const r = await relayJson(ctx, peerOr404(ctx, peer), method, path, body, 20_000)
  if (!r.ok) fail(r.message, r.status)
  return r.body as WorkflowRunView | WorkflowRun
}
