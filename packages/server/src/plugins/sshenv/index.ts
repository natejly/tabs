import net from 'node:net'
import { join } from 'node:path'
import type { Hono } from 'hono'
import { z } from 'zod'
import { isLoopback, ownerDirect } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { CtxWeakMap } from '../../rawctx.js'
import { HttpError, uid } from '../../util.js'
import { mintPairCode, revokeTree, rows as deviceRows } from '../devices/index.js'
import type { PluginManifest } from '../types.js'
import { discoverHosts, validHost, validUser, type Target } from './hosts.js'
import { buildRuntime, pack, probe, remoteDaemon, updateRemote, upload, type Built, type UpdateStage } from './runtime.js'
import { exec, Prompts, realRunner, sshError, writeAskpass, type RunOpts, type Runner } from './ssh.js'
import { keepTunnel, startRelay, type TunnelState } from './tunnel.js'

// SSH-managed environments (T3's "Add environment > SSH"): pick a host by alias, and Tabs copies its daemon runtime there over ssh, starts it, tunnels back to this server and pairs it as a computer.
// Opens a shell on another machine, so it is off until the owner turns it on, and only the owner's own token on this Mac may use it. Built against a fake ssh in tests; not tried against a real host.

const ID = 'sshenv'
const PROMPT_WAIT_MS = 190_000 // the tunnel's first connection may be waiting on a password the owner is typing (3 minute prompt)
const enabled = (ctx: Ctx): boolean => ctx.settings.pluginSetting(ID, 'enabled') === true

export interface Env { id: string; label: string; host: string; user?: string; port?: number; remotePort: number; deviceId?: string; runtimeVersion?: string; createdAt: number }
export type Stage = 'checking' | 'uploading' | 'tunnel' | 'pairing' | 'verifying' | 'ready' | 'error' | UpdateStage
interface Status { stage: Stage; error?: string; tunnel?: TunnelState; busy: boolean; host?: string; label?: string }
interface Fwd { id: string; envId: string; remotePort: number; localPort: number; stop(): void }
interface State { runner?: Runner; prompts: Prompts; askpass?: ReturnType<typeof writeAskpass>; relay?: Awaited<ReturnType<typeof startRelay>>; tunnels: Map<string, { stop(): void }>; status: Map<string, Status>; fwds: Map<string, Fwd>; built?: Promise<Built> }
const states = new CtxWeakMap<State>()
const st = (ctx: Ctx): State => states.get(ctx) ?? (states.set(ctx, { prompts: new Prompts(), tunnels: new Map(), status: new Map(), fwds: new Map() }), states.get(ctx)!)

/** Test seams: a fake ssh, a prebuilt runtime, and the tunnel starter. */
export const hooks: { runner?: (dir: string) => Runner; build?: () => Promise<Built>; tar?: (dir: string) => Promise<Buffer>; keep?: typeof keepTunnel; verifyMs?: number } = {}

const envs = (ctx: Ctx) => ctx.store<Env>('ssh_envs')
const sshDir = (ctx: Ctx) => join(ctx.cfg.dataRoot, 'ssh')
const CONTROL_DIR = `/tmp/bh-ssh-${process.getuid?.() ?? 0}` // a short path: unix sockets are limited to ~100 characters
const runner = (ctx: Ctx): Runner => (st(ctx).runner ??= hooks.runner ? hooks.runner(CONTROL_DIR) : realRunner(CONTROL_DIR))
const target = (e: Env): Target => ({ host: e.host, ...(e.user ? { user: e.user } : {}), ...(e.port ? { port: e.port } : {}) })
const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
const build = (ctx: Ctx, fresh = false): Promise<Built> => { const s = st(ctx); if (fresh) s.built = undefined; return (s.built ??= (hooks.build ?? (() => buildRuntime(join(sshDir(ctx), 'runtime'))))()) }

/** The environment's ssh options, asking the owner (through the Settings dialog) when ssh wants a password. */
function ro(ctx: Ctx, e: Env): RunOpts {
  const s = st(ctx)
  const a = (s.askpass ??= writeAskpass(sshDir(ctx), ctx.cfg.port))
  return { askpass: { script: a.script, env: a.envFor(e.id) }, batch: false }
}

async function ensureRelay(ctx: Ctx): Promise<number> {
  const s = st(ctx)
  return (s.relay ??= await startRelay(ctx.cfg.port)).port
}

function track(ctx: Ctx, e: Env, interactive = false): void {
  const s = st(ctx)
  s.tunnels.get(e.id)?.stop()
  void ensureRelay(ctx).then((localPort) => {
    s.tunnels.set(e.id, (hooks.keep ?? keepTunnel)({ controlDir: CONTROL_DIR, target: target(e), forward: { kind: 'R', remotePort: e.remotePort, localPort }, ...(interactive ? { interactive: { script: ro(ctx, e).askpass!.script, env: ro(ctx, e).askpass!.env } } : {}), onState: (tunnel, detail) => { const c = s.status.get(e.id); s.status.set(e.id, { stage: c?.stage ?? 'ready', busy: c?.busy ?? false, ...(c?.error ? { error: c.error } : tunnel === 'down' || tunnel === 'needs-auth' ? { error: detail ?? 'Disconnected' } : {}), tunnel }) } }))
  })
}

const waitFor = async (ok: () => boolean | Promise<boolean>, ms: number): Promise<boolean> => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) if (await ok()) return true; return false }

/** The remote command that joins the tunnelled server. The code is read from stdin into the daemon's environment, never into a command line: another user of the host reads `ps`, and the code is all that stands between them and a device token here. */
export const joinCommand = (remotePort: number, label: string): string => {
  const join = `join http://127.0.0.1:${remotePort} --label ${shq(label)}`
  return `IFS= read -r BH_JOIN_CODE; export BH_JOIN_CODE; ${remoteDaemon(`${join} --service`)} || ${remoteDaemon(`${join} --start`)}`
}

async function provision(ctx: Ctx, e: Env): Promise<void> {
  const s = st(ctx), set = (stage: Stage, error?: string) => s.status.set(e.id, { stage, busy: stage !== 'ready' && stage !== 'error', host: e.host, label: e.label, ...(error ? { error } : {}), tunnel: s.status.get(e.id)?.tunnel })
  const t = target(e), run = runner(ctx), o = ro(ctx, e)
  try {
    set('checking')
    await probe(run, CONTROL_DIR, t, o)
    set('uploading')
    const built = await build(ctx)
    await upload(run, CONTROL_DIR, t, await (hooks.tar ?? pack)(built.dir), o)
    set('tunnel')
    track(ctx, e, true)
    if (!(await waitFor(() => s.status.get(e.id)?.tunnel === 'up', PROMPT_WAIT_MS))) throw new Error(`The tunnel to ${e.host} did not come up${s.status.get(e.id)?.error ? `: ${s.status.get(e.id)!.error}` : ''}.`)
    set('pairing')
    const started = Date.now()
    const code = mintPairCode(ctx, `http://127.0.0.1:${e.remotePort}`, e.label)
    // The code goes over ssh's stdin into the daemon's environment, never into a command line another user of the host could read with `ps`.
    const r = await exec(run, CONTROL_DIR, t, joinCommand(e.remotePort, e.label), { ...o, input: `${code}\n`, timeoutMs: 90_000 })
    if (r.code !== 0) throw new Error(`The host could not join this server: ${sshError(r)}`)
    set('verifying')
    let id: string | undefined
    const ok = await waitFor(() => {
      id ??= deviceRows(ctx).list().find((d) => d.label === e.label && !d.revokedAt && d.createdAt >= started - 1000)?.id
      return !!id && !!ctx.bridge.listMachines().find((m) => m.machineId === id)?.online
    }, hooks.verifyMs ?? 45_000)
    if (!ok) throw new Error('The host joined but did not connect. Check boathouse-daemon status on it.')
    envs(ctx).put({ ...e, deviceId: id, runtimeVersion: built.version })
    ctx.audit.log('ssh_env_added', undefined, { envId: e.id, host: e.host })
    set('ready')
  } catch (err) {
    set('error', (err as Error).message)
    s.tunnels.get(e.id)?.stop(); s.tunnels.delete(e.id)
    envs(ctx).del(e.id)
  } finally { s.prompts.cancelFor(e.id) }
}

async function update(ctx: Ctx, e: Env): Promise<void> {
  const s = st(ctx), set = (stage: Stage, error?: string) => s.status.set(e.id, { stage, busy: stage !== 'done' && stage !== 'failed' && stage !== 'rolled-back', ...(error ? { error } : {}), tunnel: s.status.get(e.id)?.tunnel })
  try {
    const r = await updateRemote({ run: runner(ctx), dir: CONTROL_DIR, target: target(e), ro: ro(ctx, e), stage: (x) => set(x),
      build: () => build(ctx, true), tar: hooks.tar ?? pack,
      online: () => waitFor(() => !!e.deviceId && !!ctx.bridge.listMachines().find((m) => m.machineId === e.deviceId)?.online, hooks.verifyMs ?? 45_000) })
    envs(ctx).put({ ...e, runtimeVersion: r.version })
    ctx.audit.log('ssh_env_updated', undefined, { envId: e.id, version: r.version, rolledBack: r.rolledBack })
    if (r.rolledBack) set('rolled-back', `${r.error} The previous version is running again.`)
  } catch (err) { set('failed', (err as Error).message) } finally { s.prompts.cancelFor(e.id) }
}

const addBody = z.object({ host: z.string().trim().min(1).max(253).refine(validHost, 'That is not a valid host'), user: z.string().trim().max(64).refine((u) => !u || validUser(u)).optional(), port: z.number().int().min(1).max(65535).optional(), label: z.string().trim().min(1).max(60).optional() })

function freePort(): Promise<number> {
  return new Promise((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)) }) })
}

function publicRoutes(app: Hono, ctx: Ctx): void {
  // ssh's askpass helper (loopback only, one-run secret): blocks until the owner answers in Settings, 3 minutes at most.
  app.post('/api/ssh/askpass', async (c) => {
    const a = st(ctx).askpass
    if (!a || !isLoopback(c) || c.req.header('x-askpass-secret') !== a.secret) return c.json({ error: 'Not allowed' }, 403)
    const b = z.object({ id: z.string().max(80), prompt: z.string().max(1000), confirm: z.boolean().optional() }).parse(await c.req.json())
    const v = await st(ctx).prompts.ask(b.id, envs(ctx).get(b.id)?.host ?? st(ctx).status.get(b.id)?.host ?? 'host', b.prompt, b.confirm === true)
    return v === null ? c.json({ error: 'Cancelled' }, 408) : c.json({ value: v })
  })
}

function routes(app: Hono, ctx: Ctx): void {
  const gate = (c: Parameters<typeof ownerDirect>[0]) => {
    if (!ownerDirect(c)) throw new HttpError(403, 'Only the owner on this computer can use SSH environments')
    if (!enabled(ctx)) throw new HttpError(409, 'Turn on SSH environments in Settings > Connections first.')
  }
  const view = (e: Env) => { const s = st(ctx).status.get(e.id); return { ...e, ...(s ?? { stage: 'ready', busy: false }), forwards: [...st(ctx).fwds.values()].filter((f) => f.envId === e.id).map(({ id, remotePort, localPort }) => ({ id, remotePort, localPort })) } }
  const find = (id: string) => envs(ctx).get(id) ?? (() => { throw new HttpError(404, 'No such environment') })()
  app.get('/api/ssh/state', async (c) => {
    if (!ownerDirect(c)) throw new HttpError(403, 'Only the owner on this computer can use SSH environments')
    if (!enabled(ctx)) return c.json({ enabled: false, hosts: [], envs: [], prompts: [] })
    const s = st(ctx)
    const pending = [...s.status].filter(([id]) => !envs(ctx).get(id)).map(([id, x]) => ({ id, ...x })) // an add still in progress has no saved row yet
    const latest = await build(ctx).then((b) => b.version, () => undefined)
    return c.json({ enabled: true, hosts: discoverHosts(), envs: [...envs(ctx).list().map(view), ...pending.map((p) => ({ ...p, label: p.label ?? p.host ?? p.id, host: p.host ?? '', forwards: [] }))], prompts: s.prompts.list(), latest })
  })
  app.post('/api/ssh/envs', async (c) => {
    gate(c)
    const b = addBody.parse(await c.req.json())
    if (envs(ctx).list().some((e) => e.host === b.host && (e.user ?? '') === (b.user ?? '') && (e.port ?? 0) === (b.port ?? 0))) throw new HttpError(409, 'That host is already added')
    const e: Env = { id: uid(), label: b.label ?? b.host, host: b.host, ...(b.user ? { user: b.user } : {}), ...(b.port ? { port: b.port } : {}), remotePort: 47000 + Math.floor(Math.random() * 2000), createdAt: Date.now() }
    st(ctx).status.set(e.id, { stage: 'checking', busy: true, host: e.host, label: e.label })
    void provision(ctx, e)
    return c.json({ id: e.id })
  })
  app.post('/api/ssh/envs/:id/update', async (c) => {
    gate(c)
    const e = find(c.req.param('id'))
    if (st(ctx).status.get(e.id)?.busy) throw new HttpError(409, 'Already working on that environment')
    st(ctx).status.set(e.id, { stage: 'downloading', busy: true })
    void update(ctx, e)
    return c.json({ ok: true })
  })
  app.delete('/api/ssh/envs/:id', async (c) => {
    gate(c)
    const e = find(c.req.param('id')), s = st(ctx)
    s.prompts.cancelFor(e.id); s.tunnels.get(e.id)?.stop(); s.tunnels.delete(e.id); s.status.delete(e.id)
    for (const f of [...s.fwds.values()]) if (f.envId === e.id) { f.stop(); s.fwds.delete(f.id) }
    await exec(runner(ctx), CONTROL_DIR, target(e), remoteDaemon('stop'), { batch: true, timeoutMs: 20_000 }).catch(() => undefined) // best effort; a host that is gone is still removed
    if (e.deviceId) { try { revokeTree(ctx, e.deviceId, 'owner', !deviceRows(ctx).get(e.deviceId)) } catch { /* already gone */ } }
    envs(ctx).del(e.id)
    ctx.audit.log('ssh_env_removed', undefined, { envId: e.id })
    return c.json({ ok: true })
  })
  app.post('/api/ssh/prompts/:id', async (c) => {
    gate(c)
    const b = z.object({ value: z.string().max(1000).nullable() }).parse(await c.req.json())
    if (!st(ctx).prompts.answer(c.req.param('id'), b.value)) throw new HttpError(404, 'That question is no longer waiting')
    return c.json({ ok: true })
  })
  // Reach a port on the host from this computer (T3's forwarded ports): 127.0.0.1:<free port> here -> 127.0.0.1:<port> there.
  app.post('/api/ssh/envs/:id/forwards', async (c) => {
    gate(c)
    const e = find(c.req.param('id'))
    const { remotePort } = z.object({ remotePort: z.number().int().min(1).max(65535) }).parse(await c.req.json())
    const s = st(ctx)
    if ([...s.fwds.values()].some((f) => f.envId === e.id && f.remotePort === remotePort)) throw new HttpError(409, 'That port is already forwarded')
    const localPort = await freePort()
    const id = uid()
    const t = (hooks.keep ?? keepTunnel)({ controlDir: CONTROL_DIR, target: target(e), forward: { kind: 'L', remotePort, localPort }, onState: () => {} })
    s.fwds.set(id, { id, envId: e.id, remotePort, localPort, stop: t.stop })
    return c.json({ id, remotePort, localPort })
  })
  app.delete('/api/ssh/envs/:id/forwards/:fid', (c) => {
    gate(c)
    const f = st(ctx).fwds.get(c.req.param('fid'))
    if (!f || f.envId !== c.req.param('id')) throw new HttpError(404, 'No such forward')
    f.stop(); st(ctx).fwds.delete(f.id)
    return c.json({ ok: true })
  })
}

const sshenv: PluginManifest = {
  id: ID, name: 'SSH environments', icon: 'laptop', version: '1.0.0',
  description: 'Add a computer by SSH host: Tabs copies its daemon there, starts it and connects it back through a tunnel. Not tried against a real host.',
  capabilities: ['host_shell', 'fs:dataRoot', 'settings:own'],
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [], collections: ['ssh_envs'],
  halt: () => 0, // no agent work
  settings: { fields: [
    { key: 'enabled', kind: 'toggle', label: 'SSH environments', desc: 'Lets Tabs open SSH connections to computers you add, copy its daemon onto them and run it there. Off: no ssh process is ever started.', default: false },
  ] },
  publicRoutes, routes,
  start(ctx) {
    if (enabled(ctx)) for (const e of envs(ctx).list()) track(ctx, e) // tunnels come back with the app
    return () => { const s = st(ctx); for (const t of s.tunnels.values()) t.stop(); for (const f of s.fwds.values()) f.stop(); s.tunnels.clear(); s.fwds.clear(); s.relay?.close(); s.relay = undefined }
  },
}
export default sshenv
