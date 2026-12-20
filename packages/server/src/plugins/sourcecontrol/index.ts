import type { Hono } from 'hono'
import { z } from 'zod'
import { denyNonOwner } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import type { PluginManifest } from '../types.js'
import { bindGateway, forgeJson, hasToken } from './gateway.js'
import { HOSTS, isKind } from './hosts.js'
import { bind, clear, enabled, save, view } from './tokens.js'

const body = z.object({ host: z.string().max(100).optional(), token: z.string().max(2100), email: z.string().max(300).optional() })

/** Who the token belongs to, asked of the provider's own sign-in route. Read-only; the answer is a name, never the token. */
async function check(kind: string): Promise<{ ok: boolean; who?: string; error?: string }> {
  if (!isKind(kind)) return { ok: false, error: 'Unknown source control host' }
  const d = HOSTS[kind]
  if (!d.rest) return { ok: await hasToken(kind), error: 'Its command line tool uses the token; no call is made from here' }
  try {
    const path = kind === 'gitcafe' ? '/auth/principal' : kind === 'origin' ? undefined : '/user'
    if (!path) return { ok: await hasToken(kind) }
    const j = await forgeJson<Record<string, unknown>>(kind, { path })
    return { ok: true, who: String(j.handle ?? j.username ?? j.display_name ?? j.nickname ?? '').slice(0, 80) || undefined }
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Could not check' } }
}

function routes(app: Hono, ctx: Ctx): void {
  bind(ctx); bindGateway(ctx)
  app.get('/api/sourcecontrol/hosts', (c) => denyNonOwner(c) ?? c.json({ enabled: enabled(ctx), hosts: view(ctx) }))
  app.put('/api/sourcecontrol/tokens/:kind', async (c) => denyNonOwner(c) ?? c.json({ enabled: enabled(ctx), hosts: await save(ctx, { kind: c.req.param('kind'), ...body.parse(await c.req.json()) }) }))
  app.delete('/api/sourcecontrol/tokens/:kind', (c) => denyNonOwner(c) ?? c.json({ enabled: enabled(ctx), hosts: clear(ctx, c.req.param('kind')) }))
  app.post('/api/sourcecontrol/check/:kind', async (c) => denyNonOwner(c) ?? c.json(await check(c.req.param('kind'))))
}

/** Source control tokens (T3 git-review-59, settings-misc-27): a token per host, saved sealed or as a 1Password reference, or read from the server's environment. Off until the owner turns it on; unverified for every host but GitHub. */
const sourcecontrol: PluginManifest = {
  id: 'sourcecontrol', name: 'Source control tokens', icon: 'key', version: '1.0.0', description: 'Tokens for Bitbucket, GitCafe, TanStack Source, Cursor Origin, GitHub and GitLab',
  hidden: true, suggestable: false, defaultEnabled: false, tools: [], hot: [], outbound: [], collections: ['source_tokens'], routes,
  settings: { fields: [{ key: 'tokens', kind: 'toggle', label: 'Use source control tokens', desc: 'Lets Tabs sign in to Bitbucket, GitCafe, TanStack Source and Cursor Origin with a saved or server token, and pass a saved GitHub or GitLab token to gh and glab. Only you can see or change tokens: Bots never receive one, and every call goes through a fixed list of endpoints. Off by default. Unverified: built against test servers.', default: false }] },
}
export default sourcecontrol
