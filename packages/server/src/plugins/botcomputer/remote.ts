import fs from 'node:fs'
import path from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import { denyNonOwner } from '../../auth.js'
import { redactSecrets } from '../../redact.js'
import { errMsg, HttpError, uid } from '../../util.js'
import { peerForMachine, relayJson, type PeerRow } from '../claude-code/peers.js'
import { diskUsage, ensureHome, homeOf, resolveIn, wipeHome } from './home.js'
import { isCloneArgv, logFile, procsOf, remote, run, sandboxAvailable, stopAll, stopProc, tailOf, type ProcRec, type RunOpts, type RunResult } from './procs.js'
import { settingsOf } from './state.js'

// A Bot's computer can live on another linked computer (a Tabs server this one is paired with). This server still owns the Bot: its autonomy, policy,
// budgets, approvals and digest. Only the final act (run, stop, read output, wipe) crosses to the host's own botcomputer routes, which run it in the
// same Bot folder, sandbox and env scrub on that machine. Nothing here knows or cares which OS either side is.

const ACCEPT = 'botcomputer.acceptRemote'
/** The host's owner has to turn this on: a linked computer may not run commands here just because it is linked. */
export const acceptsRemote = (ctx: Ctx): boolean => kvGet(ctx.db, ACCEPT) === '1'
export const setAcceptsRemote = (ctx: Ctx, on: boolean): void => kvSet(ctx.db, ACCEPT, on ? '1' : '0')
const UNSANDBOXED = 'botcomputer.acceptUnsandboxed'
/** A host without a working sandbox (bubblewrap) runs a linked computer's commands as the user that runs Tabs, with no wall around its files. That needs its own, second yes. */
export const acceptsUnsandboxed = (ctx: Ctx): boolean => kvGet(ctx.db, UNSANDBOXED) === '1'
const KEY = /^[A-Za-z0-9_-]{8,100}$/
/** The id a remote Bot's folder has on the host. */
export const hostAgentId = (key: string): string => `remote-${key}`

// ---------------------------------------------------------------- the origin: this server owns the Bot

const peerOf = (ctx: Ctx, agentId: string): PeerRow | undefined => { const id = settingsOf(ctx, agentId).hostId; return id ? peerForMachine(ctx, id) : undefined }
const call = async <T>(ctx: Ctx, p: PeerRow, method: string, path_: string, body?: unknown, ms?: number): Promise<T> => {
  const r = await relayJson(ctx, p, method, path_, body, ms)
  if (!r.ok) throw new Error(r.status === 502 || (r.status === 403 && /sandbox/i.test(r.message)) ? r.message : r.status === 403 ? `${p.name} does not host Bot computers for linked computers. Turn that on there first.` : r.message)
  return r.body as T
}

remote.via = (ctx, agentId) => peerOf(ctx, agentId)?.id
remote.run = async (ctx, hostId, o: RunOpts, signal): Promise<RunResult> => {
  const p = peerOf(ctx, o.agentId)
  if (!p || p.id !== hostId) throw new Error('The computer hosting this Bot is not linked any more.')
  // Compare canonical paths on both sides (macOS aliases /var to /private/var).
  const home = resolveIn(homeOf(ctx, o.agentId))
  const rel = path.relative(home, resolveIn(home, o.cwd))
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('That folder is outside the Bot computer.')
  if (signal?.aborted) throw new Error('Cancelled')
  // A placeholder record exists before the relay call, so Stop (and the abort below) can reach the host process while the call is in flight.
  const id = uid()
  procsOf(ctx).put({ id, agentId: o.agentId, pid: 0, command: redactSecrets(o.command).slice(0, 2000), cwd: o.cwd, startedAt: Date.now(), status: 'running', bg: !!o.bg, sandbox: 'none', host: p.id })
  const onAbort = () => { stopProc(ctx, id, 'aborted') }
  signal?.addEventListener('abort', onAbort, { once: true })
  let r: { rec: ProcRec; output: string; exitCode: number | null; timedOut: boolean }
  try {
    r = await call<{ rec: ProcRec; output: string; exitCode: number | null; timedOut: boolean }>(ctx, p, 'POST', '/api/botcomputer/host/exec', { id, key: o.agentId, command: o.command, cwd: rel || '.', bg: !!o.bg, timeoutMs: o.timeoutMs, noSandbox: !!o.noSandbox, ...(o.noSandbox ? { argv: o.argv } : {}), ownerEnv: !!o.ownerEnv }, (o.timeoutMs ?? 120_000) + 20_000)
  } catch (e) {
    const cur = procsOf(ctx).get(id)
    if (cur) procsOf(ctx).put({ ...cur, status: cur.status === 'stopped' ? 'stopped' : 'exited', endedAt: Date.now() })
    throw e
  } finally { signal?.removeEventListener('abort', onAbort) }
  const stopped = procsOf(ctx).get(id)?.status === 'stopped'
  const rec: ProcRec = { ...r.rec, id, agentId: o.agentId, host: p.id, cwd: o.cwd, ...(stopped ? { status: 'stopped' as const } : {}) }
  procsOf(ctx).put(rec)
  try { fs.mkdirSync(path.dirname(logFile(ctx, rec)), { recursive: true }); fs.writeFileSync(logFile(ctx, rec), r.output ?? '') } catch { /* the tail is a convenience */ }
  return { rec, output: r.output ?? '', exitCode: r.exitCode, timedOut: r.timedOut }
}
remote.stop = (ctx, rec) => {
  const p = peerOf(ctx, rec.agentId)
  if (!p) return false
  void call(ctx, p, 'POST', '/api/botcomputer/host/stop', { key: rec.agentId, id: rec.id }).catch(() => {})
  return true
}

export interface RemoteInfo { host: string; home: string; diskMb: number; isolation: 'sandbox' | 'policy'; at: number; error?: string }
const infos = new Map<string, RemoteInfo>()
export const remoteInfoOf = (agentId: string): RemoteInfo | undefined => infos.get(agentId)
export const hostedElsewhere = (ctx: Ctx, agentId: string): boolean => !!peerOf(ctx, agentId)

/** Refresh the status of a remote Bot's processes and its folder facts from the host. Quiet when the host is offline: the last known state stays. */
export async function syncRemote(ctx: Ctx, agentId: string): Promise<void> {
  const p = peerOf(ctx, agentId)
  if (!p) { infos.delete(agentId); return }
  try {
    const r = await call<{ home: string; diskBytes: number; isolation: 'sandbox' | 'policy'; procs: (ProcRec & { tail: string })[] }>(ctx, p, 'GET', `/api/botcomputer/host/status?key=${encodeURIComponent(agentId)}`, undefined, 15_000)
    infos.set(agentId, { host: p.name, home: r.home, diskMb: Math.round(r.diskBytes / (1024 * 1024)), isolation: r.isolation, at: Date.now() })
    for (const rp of r.procs) {
      const cur = procsOf(ctx).get(rp.id)
      if (!cur || cur.host !== p.id) continue
      procsOf(ctx).put({ ...cur, status: cur.status === 'stopped' && rp.status === 'running' ? 'stopped' : rp.status, exitCode: rp.exitCode, endedAt: rp.endedAt })
      try { fs.writeFileSync(logFile(ctx, cur), rp.tail ?? '') } catch { /* no log */ }
    }
  } catch (e) { infos.set(agentId, { ...(infos.get(agentId) ?? { host: p.name, home: '', diskMb: 0, isolation: 'policy' as const }), at: Date.now(), error: errMsg(e).slice(0, 160) }) }
}

export async function wipeRemote(ctx: Ctx, agentId: string): Promise<boolean> {
  const p = peerOf(ctx, agentId)
  if (!p) return false
  await call(ctx, p, 'POST', '/api/botcomputer/host/wipe', { key: agentId, confirm: 'wipe' })
  for (const r of procsOf(ctx).list(agentId)) if (r.host) procsOf(ctx).del(r.id)
  return true
}

// ---------------------------------------------------------------- the host: this server only runs and reports

export function hostRoutes(app: Hono, ctx: Ctx): void {
  const gate = (c: Parameters<typeof denyNonOwner>[0]) => {
    const no = denyNonOwner(c, 'Only the owner can run a Bot computer here'); if (no) return no
    if (!acceptsRemote(ctx)) return c.json({ error: 'not_hosting', message: 'This computer is not set to host Bot computers for linked computers.' }, 403)
    return undefined
  }
  const home = (key: string): { id: string; home: string } => {
    if (!KEY.test(key)) throw new HttpError(400, 'Bad key')
    const id = hostAgentId(key)
    return { id, home: ensureHome(ctx, id, 'Bot') }
  }
  app.post('/api/botcomputer/host/exec', async (c) => {
    const no = gate(c); if (no) return no
    const b = z.object({ key: z.string(), command: z.string().min(1).max(8000), cwd: z.string().max(500).default('.'), bg: z.boolean().default(false), timeoutMs: z.number().int().min(1000).max(540_000).optional(), noSandbox: z.boolean().default(false), argv: z.array(z.string().max(2000)).max(20).optional(), ownerEnv: z.boolean().default(false), id: z.string().regex(KEY).optional() }).parse(await c.req.json())
    const h = home(b.key)
    if (b.id && procsOf(ctx).get(b.id)) throw new HttpError(409, 'Process id in use')
    // Only the origin's own clone step runs outside the sandbox, as exactly that argv (a URL source, no shell): nothing else rides along with it.
    if (b.noSandbox && !isCloneArgv(b.argv, false)) throw new HttpError(400, 'Only a clone may run unsandboxed')
    if (!b.noSandbox && !sandboxAvailable() && !acceptsUnsandboxed(ctx)) return c.json({ error: 'not_sandboxed', message: 'This computer has no sandbox (bubblewrap) for Bot computers, so it will not run a linked computer\'s commands. Its owner can allow that with the unsandboxed switch.' }, 403)
    const r = await run(ctx, { agentId: h.id, command: b.noSandbox ? b.argv!.join(' ') : b.command, argv: b.noSandbox ? b.argv : undefined, cwd: resolveIn(h.home, b.cwd), bg: b.bg, timeoutMs: b.timeoutMs, noSandbox: b.noSandbox, id: b.id }) // never ownerEnv: a linked computer's request must not get the host owner's HOME and git/gh sign-in
    ctx.audit.log('botcomputer_host_exec', h.id, { command: b.command.slice(0, 200), bg: b.bg })
    return c.json({ rec: r.rec, output: r.output.slice(-200_000), exitCode: r.exitCode, timedOut: r.timedOut })
  })
  app.get('/api/botcomputer/host/status', (c) => {
    const no = gate(c); if (no) return no
    const h = home(c.req.query('key') ?? '')
    const procs = procsOf(ctx).list(h.id).sort((a, b) => b.startedAt - a.startedAt).slice(0, 30).map((r) => ({ ...r, tail: tailOf(logFile(ctx, r)) }))
    return c.json({ home: h.home, diskBytes: diskUsage(h.home).bytes, isolation: sandboxAvailable() ? 'sandbox' : 'policy', procs })
  })
  app.post('/api/botcomputer/host/stop', async (c) => {
    const no = gate(c); if (no) return no
    const b = z.object({ key: z.string(), id: z.string().optional() }).parse(await c.req.json())
    const h = home(b.key)
    return c.json({ stopped: b.id ? (procsOf(ctx).get(b.id)?.agentId === h.id && stopProc(ctx, b.id, 'origin stop') ? 1 : 0) : stopAll(ctx, h.id, 'origin stop') })
  })
  app.post('/api/botcomputer/host/wipe', async (c) => {
    const no = gate(c); if (no) return no
    const b = z.object({ key: z.string(), confirm: z.literal('wipe') }).parse(await c.req.json())
    const h = home(b.key)
    stopAll(ctx, h.id, 'wipe')
    await new Promise((r) => setTimeout(r, 300))
    wipeHome(ctx, h.id, 'Bot')
    return c.json({ ok: true })
  })
  // The owner of THIS computer decides whether linked computers may put Bot computers on it. Not reachable by a link's own token (outside its scope prefix).
  app.get('/api/botcomputer/host-accept', (c) => c.json({ on: acceptsRemote(ctx), unsandboxed: acceptsUnsandboxed(ctx), sandbox: sandboxAvailable() }))
  app.put('/api/botcomputer/host-accept', async (c) => {
    const no = denyNonOwner(c, 'Only the home device can change this'); if (no) return no
    const b = z.object({ on: z.boolean().optional(), unsandboxed: z.boolean().optional() }).parse(await c.req.json())
    if (b.on !== undefined) setAcceptsRemote(ctx, b.on)
    if (b.unsandboxed !== undefined) kvSet(ctx.db, UNSANDBOXED, b.unsandboxed ? '1' : '0') // allows a linked computer to run commands here as you when there is no sandbox
    ctx.audit.log('botcomputer_host_accept', undefined, { on: b.on, unsandboxed: b.unsandboxed })
    return c.json({ on: acceptsRemote(ctx), unsandboxed: acceptsUnsandboxed(ctx) })
  })
}
