import { execFile } from 'node:child_process'
import os from 'node:os'
import type { Hono } from 'hono'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import { errMsg, HttpError } from '../../util.js'
import { folderCaps, forgetProbes } from '../claude-code/caps.js'
import { cliEnv } from '../claude-code/climgmt.js'
import { childEnv } from '../claude-code/term.js'
import { resolveCodex } from '../codex-cli/cli.js'

/** Sign in to an MCP server an agent loads from its own config (Claude, Codex): the agent's own `mcp login` runs, the owner approves in the browser, and for a browser on another computer pastes the final redirect URL into Finish sign-in. */
const NAME = /^[\w.@:][\w.@:-]{0,99}$/
export type AgentServer = { name: string; status: string; needsSignIn: boolean }

/** `codex mcp list --json`: name and auth state per server. Unreadable output names none. */
export function codexServers(out: string): AgentServer[] {
  try {
    const l = JSON.parse(out) as unknown
    return (Array.isArray(l) ? l : []).flatMap((x: Record<string, unknown>) => {
      if (typeof x?.name !== 'string') return []
      const auth = String(x.auth_status ?? x.authStatus ?? '')
      return [{ name: x.name, status: auth || (x.enabled === false ? 'disabled' : 'ready'), needsSignIn: /not.?logged|unauth|needs/i.test(auth) }]
    })
  } catch { return [] }
}
const run = (bin: string, args: string[]): Promise<string> => new Promise((ok) => execFile(bin, args, { cwd: os.homedir(), env: childEnv() as NodeJS.ProcessEnv, timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }, (_e, out) => ok(String(out))))
/** A pasted redirect URL goes to the agent's own callback listener, on this computer only. */
export const loopbackUrl = (v: unknown): URL => {
  let u: URL
  try { u = new URL(String(v).trim()) } catch { throw new HttpError(400, 'Paste the whole address the browser ended on') }
  if (u.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) || !u.searchParams.get('code')) throw new HttpError(400, 'That is not the sign-in redirect: it should start with http://localhost and carry a code')
  return u
}

export function agentSignInRoutes(app: Hono, ctx: Ctx): void {
  app.get('/api/code-mcp/agent-signins', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const claude = await folderCaps(ctx, os.homedir()).then((x) => x.mcp ?? [], () => [])
    const bin = resolveCodex()
    const codex = bin ? codexServers(await run(bin, ['mcp', 'list', '--json'])) : []
    return c.json({ claude: claude.map((s) => ({ name: s.name, status: s.status, needsSignIn: /auth/i.test(s.status) })), codex, codexInstalled: !!bin })
  })
  app.post('/api/code-mcp/agent-signins/:agent/:name/login', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const name = c.req.param('name')
    if (!NAME.test(name)) throw new HttpError(400, 'Not a server name')
    if (c.req.param('agent') === 'claude') { const r = await cliEnv.login(ctx, ['mcp', 'login', name]); forgetProbes(); return c.json(r) }
    const bin = resolveCodex()
    if (c.req.param('agent') !== 'codex' || !bin) throw new HttpError(409, 'Codex is not installed')
    return c.json(await cliEnv.login(ctx, ['mcp', 'login', name], bin))
  })
  app.post('/api/code-mcp/agent-signins/codex/finish', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const u = loopbackUrl(((await c.req.json().catch(() => ({}))) as { url?: unknown }).url)
    try { const r = await fetch(u, { signal: AbortSignal.timeout(8000), redirect: 'manual' }); return c.json({ ok: r.status < 500 }) } catch (e) { throw new HttpError(503, `Codex did not answer on ${u.host}: ${errMsg(e)}`) }
  })
}
