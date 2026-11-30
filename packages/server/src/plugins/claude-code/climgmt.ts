import { execFile, spawn } from 'node:child_process'
import os from 'node:os'
import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { redactSecrets } from '../../redact.js'
import { HttpError, errMsg } from '../../util.js'
import { folderCaps, forgetProbes } from './caps.js'
import { resolveClaudeCli } from './cli.js'
import { config, repoOf } from './store.js'
import { childEnv } from './term.js'

/**
 * Claude Code's own management commands, run for the owner from the app: MCP servers (`claude mcp list/add-json/remove/login/logout`), plugins and marketplaces
 * (`claude plugin ...`), background sessions started elsewhere (`claude agents --json`, `logs`, `stop`, `rm`, `respawn`), `claude doctor` and `claude auth status/logout`.
 * Owner only; no shell (execFile with argv), and no value may start with "-" so nothing a field holds is read as a flag.
 */
export interface CliOut { code: number; stdout: string; stderr: string }
const resolve = (ctx: Ctx): string => { const c = resolveClaudeCli(config(ctx).cliPath); if (!c) throw new HttpError(409, 'Claude Code CLI not found. Install it, or set its path in Settings.'); return c }
/** Test seam: running the CLI. */
export const cliEnv = {
  run: (ctx: Ctx, args: string[], o: { cwd?: string; timeoutMs?: number } = {}): Promise<CliOut> => new Promise((ok) => {
    execFile(resolve(ctx), args, { cwd: o.cwd ?? os.homedir(), env: { ...childEnv(), DISABLE_AUTOUPDATER: '1' }, timeout: o.timeoutMs ?? 60_000, maxBuffer: 4 * 1024 * 1024 }, (e, stdout, stderr) => ok({ code: e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : 1) : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') }))
  }),
  /** A login that waits for the browser: started, its first link read, then left to finish (or time out after 10 minutes). */
  login: (ctx: Ctx, args: string[]): Promise<{ url?: string; out: string }> => new Promise((ok) => {
    const p = spawn(resolve(ctx), args, { cwd: os.homedir(), env: { ...childEnv(), DISABLE_AUTOUPDATER: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    const kill = setTimeout(() => p.kill(), 600_000); kill.unref()
    const done = (url?: string) => ok({ ...(url ? { url } : {}), out: clean(out).slice(-2000) })
    const seen = (d: Buffer) => { out += d.toString(); const m = /https?:\/\/[^\s"'<>]+/.exec(out); if (m) done(m[0]) }
    p.stdout.on('data', seen); p.stderr.on('data', seen)
    p.on('close', () => { clearTimeout(kill); done() })
    setTimeout(() => done(), 15_000).unref()
  }),
}
// eslint-disable-next-line no-control-regex
const clean = (t: string): string => redactSecrets(t.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\r/g, ''))
const ARG = z.string().trim().min(1).max(500).refine((v) => !v.startsWith('-'), 'may not start with "-"')
const NAME = z.string().regex(/^[\w.@:-]{1,100}$/)
const SCOPE = z.enum(['user', 'project', 'local'])
const parseJson = <T>(o: CliOut, what: string): T => { try { return JSON.parse(o.stdout) as T } catch { throw new HttpError(503, `${what}: ${clean(o.stderr || o.stdout).slice(0, 300) || 'no answer'}`) } }
const ok = (o: CliOut, what: string): string => { if (o.code !== 0) throw new HttpError(400, `${what} failed: ${clean(o.stderr || o.stdout).trim().slice(0, 500) || `exit ${o.code}`}`); return clean(o.stdout).trim().slice(0, 20_000) }
async function body<T>(c: { req: { json(): Promise<unknown> } }, schema: z.ZodType<T>): Promise<T> {
  const p = schema.safeParse(await c.req.json().catch(() => null))
  if (!p.success) throw new HttpError(400, p.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return p.data
}
const repoCwd = (ctx: Ctx, repoId?: string): string => { if (!repoId) return os.homedir(); const r = repoOf(ctx, repoId); if (!r) throw new HttpError(404, 'No such repo'); return r.path }

export function cliRoutes(app: Hono, ctx: Ctx): void {
  const owner = (c: Parameters<typeof denyNonOwner>[0]) => denyNonOwner(c)
  // MCP servers: status as Claude Code reports it (the same probe sessions use), plus the CLI's own listing
  app.get('/api/claude-code/cli/mcp', async (c) => {
    const no = owner(c); if (no) return no
    const cwd = repoCwd(ctx, c.req.query('repoId') || undefined)
    const [caps, list] = await Promise.all([folderCaps(ctx, cwd).catch((e) => ({ error: errMsg(e) }) as const), cliEnv.run(ctx, ['mcp', 'list'], { cwd })])
    return c.json({ servers: 'error' in caps ? [] : caps.mcp ?? [], listing: clean(list.stdout).trim().slice(0, 20_000), ...('error' in caps ? { error: caps.error } : {}) })
  })
  app.post('/api/claude-code/cli/mcp', async (c) => {
    const no = owner(c); if (no) return no
    const b = await body(c, z.object({ name: NAME, config: z.record(z.unknown()), scope: SCOPE, repoId: z.string().max(64).optional() }))
    const r = ok(await cliEnv.run(ctx, ['mcp', 'add-json', b.name, JSON.stringify(b.config), '--scope', b.scope], { cwd: repoCwd(ctx, b.repoId) }), 'Adding the MCP server')
    forgetProbes()
    return c.json({ ok: true, output: r })
  })
  app.delete('/api/claude-code/cli/mcp/:name', async (c) => {
    const no = owner(c); if (no) return no
    const name = NAME.parse(c.req.param('name')), scope = SCOPE.optional().parse(c.req.query('scope') || undefined)
    const r = ok(await cliEnv.run(ctx, ['mcp', 'remove', name, ...(scope ? ['--scope', scope] : [])], { cwd: repoCwd(ctx, c.req.query('repoId') || undefined) }), 'Removing the MCP server')
    forgetProbes()
    return c.json({ ok: true, output: r })
  })
  app.post('/api/claude-code/cli/mcp/:name/login', async (c) => {
    const no = owner(c); if (no) return no
    const r = await cliEnv.login(ctx, ['mcp', 'login', NAME.parse(c.req.param('name'))])
    forgetProbes()
    return c.json(r)
  })
  app.post('/api/claude-code/cli/mcp/:name/logout', async (c) => {
    const no = owner(c); if (no) return no
    const r = ok(await cliEnv.run(ctx, ['mcp', 'logout', NAME.parse(c.req.param('name'))]), 'Signing out of the MCP server')
    forgetProbes()
    return c.json({ ok: true, output: r })
  })
  // Plugins and marketplaces
  app.get('/api/claude-code/cli/plugins', async (c) => {
    const no = owner(c); if (no) return no
    const [p, m] = await Promise.all([cliEnv.run(ctx, ['plugin', 'list', '--json']), cliEnv.run(ctx, ['plugin', 'marketplace', 'list', '--json'])])
    return c.json({ plugins: parseJson<unknown[]>(p, 'Listing plugins'), marketplaces: m.code === 0 ? (() => { try { return JSON.parse(m.stdout) as unknown } catch { return [] } })() : [] })
  })
  app.post('/api/claude-code/cli/plugins', async (c) => {
    const no = owner(c); if (no) return no
    const b = await body(c, z.object({ action: z.enum(['install', 'enable', 'disable', 'uninstall', 'update']), plugin: ARG, scope: SCOPE.optional() }))
    const r = ok(await cliEnv.run(ctx, ['plugin', b.action, b.plugin, ...(b.scope ? ['--scope', b.scope] : [])], { timeoutMs: 180_000 }), `${b.action[0]!.toUpperCase()}${b.action.slice(1)} ${b.plugin}`)
    forgetProbes()
    return c.json({ ok: true, output: r })
  })
  app.post('/api/claude-code/cli/marketplaces', async (c) => {
    const no = owner(c); if (no) return no
    const b = await body(c, z.object({ source: ARG }))
    return c.json({ ok: true, output: ok(await cliEnv.run(ctx, ['plugin', 'marketplace', 'add', b.source], { timeoutMs: 180_000 }), 'Adding the marketplace') })
  })
  app.delete('/api/claude-code/cli/marketplaces/:name', async (c) => {
    const no = owner(c); if (no) return no
    return c.json({ ok: true, output: ok(await cliEnv.run(ctx, ['plugin', 'marketplace', 'remove', NAME.parse(c.req.param('name'))]), 'Removing the marketplace') })
  })
  // Background sessions Claude Code runs on its own (started with --bg elsewhere)
  app.get('/api/claude-code/cli/agents', async (c) => {
    const no = owner(c); if (no) return no
    return c.json({ agents: parseJson<unknown[]>(await cliEnv.run(ctx, ['agents', '--json', '--all']), 'Listing background sessions') })
  })
  app.post('/api/claude-code/cli/agents/:id/:action', async (c) => {
    const no = owner(c); if (no) return no
    const action = z.enum(['stop', 'rm', 'logs', 'respawn']).parse(c.req.param('action'))
    const id = ARG.parse(c.req.param('id'))
    return c.json({ ok: true, output: ok(await cliEnv.run(ctx, [action, id]), `${action} ${id}`) })
  })
  // Health and sign-in
  app.post('/api/claude-code/cli/doctor', async (c) => {
    const no = owner(c); if (no) return no
    const r = await cliEnv.run(ctx, ['doctor'], { timeoutMs: 60_000 })
    return c.json({ ok: r.code === 0, output: clean(`${r.stdout}${r.stderr ? `\n${r.stderr}` : ''}`).trim().slice(0, 20_000) })
  })
  app.get('/api/claude-code/cli/auth', async (c) => {
    const no = owner(c); if (no) return no
    return c.json(parseJson<Record<string, unknown>>(await cliEnv.run(ctx, ['auth', 'status', '--json']), 'Reading the sign-in status'))
  })
  app.post('/api/claude-code/cli/auth/logout', async (c) => {
    const no = owner(c); if (no) return no
    return c.json({ ok: true, output: ok(await cliEnv.run(ctx, ['auth', 'logout']), 'Signing out') })
  })
  app.post('/api/claude-code/cli/setup-token', async (c) => {
    const no = owner(c); if (no) return no
    return c.json(await cliEnv.login(ctx, ['setup-token']))
  })
}
