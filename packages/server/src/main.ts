import { serve } from '@hono/node-server'
import { apiKey, ensureToken, envPaths, loadConfig, loadEnvFiles } from './config.js'
import { createClaude } from './claude.js'
import { createCtx, recover } from './ctx.js'
import { createApp } from './http.js'

loadEnvFiles()
const cfg = loadConfig()
const key = apiKey()
if (!key) console.error(`[server] ERROR: No Claude API key: set ANTHROPIC_API_KEY or CLAUDE_KEY. Checked .env files:\n  ${envPaths().join('\n  ')}`)

const ctx = createCtx({ cfg, claude: createClaude(key) })
await recover(ctx)
const token = ensureToken(cfg.dataRoot)
const server = serve({ fetch: createApp(ctx, token).fetch, port: cfg.port, hostname: '127.0.0.1' }, (i) =>
  console.log(`[server] listening on http://127.0.0.1:${i.port} (data: ${cfg.dataRoot})`),
)

const shutdown = () => {
  ctx.plugins.stop()
  ctx.scheduler.stop()
  server.close()
  ctx.db.close()
  process.exit(0)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
