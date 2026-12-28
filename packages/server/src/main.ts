import '@tabs/protocol/envcompat' // first: later modules read env as they load
import { join } from 'node:path'
import { dataRootWarning, leaveAppBundle, resolveDataRoot } from '@tabs/protocol/dataroot'
import { resolveLoginPath } from '@tabs/protocol/loginpath'
import { log } from './log.js';
import { serve } from '@hono/node-server'
import type { Hono } from 'hono'
import { installProcessHandlers } from './errors.js'
import { rememberEnvSecrets } from './redact.js'
import { ensureToken, envPaths, loadConfig, loadEnvFiles, loadOuterEnv } from './config.js'
import { IN_USE_EXIT } from '@tabs/protocol/datalock'
import { inUseText, lockDataRoot } from './datalock.js'
import { onHold } from './bootstate.js'
import { startFolder, takeOver } from './datafolder.js'
import { startDbBackups } from './db.js'
import { drain } from './drain.js'
import { createCtx, recover, type Ctx } from './ctx.js'
import { keyForBase, localBaseFor } from './plugins/local/index.js'
import { planFor } from './plugins/chatgpt/session.js'
import { cliClient } from './providers/cliclient.js'
import { createRouter } from './providers/router.js'
import { createApp, createHoldApp } from './http.js'
import { refuseUpgrade, upgradeListener } from './upgrade.js'
import { createFakeClaude } from './providers/fake.js'
import { attachBind, busyPortText, configureServer, LOCAL_HOST, closeExtra, listenExtra, readExtraBind, bindHosts } from './bind.js'

resolveLoginPath(process.env, { cacheFile: join(resolveDataRoot(), 'login-path.json') }) // GUI-launched app has a bare PATH; every child shell inherits this one
installProcessHandlers()
const left = leaveAppBundle(resolveDataRoot()) // before anything reads or spawns relative to cwd: a write into the signed bundle breaks its seal
if (left) log.info('server', `[server] ${left}`)
const split = dataRootWarning()
if (split) log.error('server', `[server] ${split}`)
const named = resolveDataRoot()
loadOuterEnv(named) // these may set the data folder and the port, as the environment does
const folder = await startFolder(Number(process.env.PORT ?? 4000)) // when another data folder was chosen: before that folder's .env is read
/** A start that fails on a folder it opens for the first time notes why; whoever keeps the server running starts it again, on the folder used before. */
const onFolder = async <T>(fn: () => T | Promise<T>): Promise<T> => { try { return await fn() } catch (e) { if (folder?.failed(e)) process.exit(1); throw e } }
loadEnvFiles(folder?.root ?? named)
rememberEnvSecrets()
const cfg = await onFolder(() => loadConfig(process.env, folder?.root))
// Before the database is opened: recover() ends the jobs and replays the messages of a server that still runs.
const lock = folder?.lock ?? await lockDataRoot(cfg.dataRoot, cfg.port)
if (lock.inUse) {
  log.error('server', inUseText(cfg.dataRoot, lock.inUse.by))
  process.exit(IN_USE_EXIT)
}
// Keys come from Settings (encrypted) or the server's .env, looked up per call.
let ctx!: Ctx
ctx = await onFolder(() => createCtx({ cfg, claude: process.env.TABS_FAKE_PROVIDER === '1' ? createFakeClaude() : createRouter((p, m) => (p === 'local' ? keyForBase(ctx, localBaseFor(ctx, m)) : undefined), undefined, (m) => localBaseFor(ctx, m), () => planFor(ctx), cliClient) }))
await onFolder(() => takeOver(ctx, folder?.told)) // first: recovery already talks to paired devices
let app: Pick<Hono, 'fetch'>
let onUp: ReturnType<typeof upgradeListener>
let server: ReturnType<typeof serve> | undefined
let stopBackups = () => {}
let ready = false // not while a hold only says how far the start got: that start can still fail
/** Opens the port, and from then on a signal stops the server in order. */
const listen = (): void => {
  const fetch = (req: Request, env?: unknown) => app.fetch(req, env as never) // looked up per request: what answers changes when a hold ends
  const upgrade: typeof onUp = (req, socket, head) => onUp(req, socket, head)
  server = serve({ fetch, port: cfg.port, hostname: LOCAL_HOST }, (info) => {
    if (ready) folder?.up() // first: from here on the app looks for this folder's server
    log.info('server', `[server] listening on http://127.0.0.1:${info.port} (data: ${cfg.dataRoot})`)
    attachBind(info.port, fetch, upgrade)
    // The tailnet address may not be assigned yet at boot (Tailscale still starting): retry on a backoff while the saved host stays unbound.
    const bindExtra = (delay: number): void => {
      const host = readExtraBind(ctx)
      if (!host || bindHosts().includes(host)) return
      void listenExtra(host).then((r) => {
        if (!r.restartRequired) return log.info('server', `[server] also listening on http://${host}:${info.port}`)
        log.error('server', `[server] extra bind ${host} failed; retrying in ${delay / 1000} s`)
        setTimeout(() => bindExtra(Math.min(delay * 2, 300_000)), delay).unref()
      })
    }
    bindExtra(5000)
  })
  server.on('upgrade', upgrade)
  // A second server on a taken port (pnpm dev while the installed app holds 4000) died as a bare uncaughtException that was retried 8 times.
  server.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EADDRINUSE') throw e
    folder?.failed(new Error(busyPortText(cfg.port)))
    log.error('server', busyPortText(cfg.port), { fatal: true }) // the desktop's start dialog shows a fatal line's words
    process.exit(1)
  })
  configureServer(server as unknown as import('node:http').Server)
  process.on('SIGINT', () => void shutdown())
  process.on('SIGTERM', () => void shutdown())
}

let stopping = false
const shutdown = async () => {
  if (stopping) return // SIGINT then SIGTERM must not run it twice
  stopping = true
  ctx.boot.to('stopping')
  stopBackups()
  if (cfg.drainMs) await drain(ctx, cfg.drainMs)
  ctx.tasks.stop()
  await ctx.plugins.stop() // async stops (child kill escalation) get up to 3 s before exit
  ctx.scheduler.stop()
  closeExtra()
  server!.close()
  ctx.db.close()
  lock.release() // last: the next server starts the moment it is free
  process.exit(0)
}

/** On hold: answers before the work starts, so an update can see how far this server got. */
const listenOnHold = (): void => {
  if (server) return
  app = createHoldApp(ctx)
  onUp = refuseUpgrade
  listen()
}
if (onHold(cfg)) listenOnHold()
await onFolder(() => recover(ctx, listenOnHold))
if (cfg.dataRoot !== ':memory:') stopBackups = startDbBackups(ctx.db, cfg.dataRoot)
const token = ensureToken(cfg.dataRoot)
app = createApp(ctx, token)
onUp = upgradeListener(ctx)
ready = true
if (!server) listen()
else if (server.listening) folder?.up()
