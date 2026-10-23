import { serve } from '@hono/node-server'
import { rememberEnvSecrets } from './redact.js'
import { ensureToken, envPaths, loadConfig, loadEnvFiles } from './config.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { resolveKey } from './providers/keys.js'
import { createRouter } from './providers/router.js'
import { createApp } from './http.js'
import { upgradeListener } from './upgrade.js'
import { createFakeClaude } from './providers/fake.js'

loadEnvFiles()
rememberEnvSecrets()
const cfg = loadConfig()
// Keys come from Settings (encrypted) or the server's .env, looked up per call.
let ctx!: Ctx
ctx = createCtx({ cfg, claude: process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? createFakeClaude() : createRouter((p) => resolveKey(ctx, p)?.key) })
if (!resolveKey(ctx, 'anthropic')) console.warn(`[server] No Claude API key: set ANTHROPIC_API_KEY or CLAUDE_KEY in .env, or add a key in Settings. Checked .env files:\n  ${envPaths().join('\n  ')}`)
await recover(ctx)
const token = ensureToken(cfg.dataRoot)
const server = serve({ fetch: createApp(ctx, token).fetch, port: cfg.port, hostname: '127.0.0.1' }, (i) =>
  console.log(`[server] listening on http://127.0.0.1:${i.port} (data: ${cfg.dataRoot})`),
)
server.on('upgrade', upgradeListener(ctx))

const shutdown = () => {
  ctx.tasks.stop()
  ctx.plugins.stop()
  ctx.scheduler.stop()
  server.close()
  ctx.db.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
