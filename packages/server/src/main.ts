import { dataRootWarning, leaveAppBundle, resolveDataRoot } from '@boathouse/protocol/dataroot'
import { log } from './log.js';
import { serve } from '@hono/node-server'
import { installProcessHandlers } from './errors.js'
import { rememberEnvSecrets } from './redact.js'
import { ensureToken, envPaths, loadConfig, loadEnvFiles } from './config.js'
import { startDbBackups } from './db.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { activeBase, localKey } from './plugins/local/index.js'
import { resolveKey } from './providers/keys.js'
import { planFor } from './plugins/chatgpt/session.js'
import { cliClient, providerClient } from './providers/cliclient.js'
import { createRouter } from './providers/router.js'
import { createApp } from './http.js'
import { upgradeListener } from './upgrade.js'
import { createFakeClaude } from './providers/fake.js'
import { attachBind, LOCAL_HOST, closeExtra, listenExtra, readExtraBind } from './bind.js'

installProcessHandlers()
const left = leaveAppBundle(resolveDataRoot()) // before anything reads or spawns relative to cwd: a write into the signed bundle breaks its seal
if (left) log.info('server', `[server] ${left}`)
const split = dataRootWarning()
if (split) log.error('server', `[server] ${split}`)
loadEnvFiles()
rememberEnvSecrets()
const cfg = loadConfig()
// Keys come from Settings (encrypted) or the server's .env, looked up per call.
let ctx!: Ctx
ctx = createCtx({ cfg, claude: process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? createFakeClaude() : createRouter((p) => (p === 'local' ? localKey(ctx) : resolveKey(ctx, p)?.key), undefined, () => activeBase(ctx), () => planFor(ctx), cliClient, (id) => ctx.settings.get().customProviders.find((c) => c.id === id), providerClient) })
if (!resolveKey(ctx, 'anthropic')) log.warn('server', `[server] No Claude API key: set ANTHROPIC_API_KEY or CLAUDE_KEY in .env, or add a key in Settings. Checked .env files:\n  ${envPaths().join('\n  ')}`)
await recover(ctx)
const stopBackups = cfg.dataRoot === ':memory:' ? () => {} : startDbBackups(ctx.db, cfg.dataRoot)
const token = ensureToken(cfg.dataRoot)
const app = createApp(ctx, token)
const onUp = upgradeListener(ctx)
const server = serve({ fetch: app.fetch, port: cfg.port, hostname: LOCAL_HOST }, (info) => {
  log.info('server', `[server] listening on http://127.0.0.1:${info.port} (data: ${cfg.dataRoot})`)
  attachBind(info.port, app.fetch, onUp)
  const host = readExtraBind(ctx)
  if (!host) return
  void listenExtra(host).then((r) => {
    if (r.restartRequired) log.error('server', `[server] extra bind ${host} failed; restart required`)
    else log.info('server', `[server] also listening on http://${host}:${info.port}`)
  })
})
server.on('upgrade', onUp)

let stopping = false
const shutdown = async () => {
  if (stopping) return // SIGINT then SIGTERM must not run it twice
  stopping = true
  stopBackups()
  ctx.tasks.stop()
  await ctx.plugins.stop() // async stops (child kill escalation) get up to 3 s before exit
  ctx.scheduler.stop()
  closeExtra()
  server.close()
  ctx.db.close()
  process.exit(0)
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())
