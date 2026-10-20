import type { LibraryDocument, Memory } from '@grokbot/protocol'
import { Agents } from './agents.js'
import { Audit } from './audit.js'
import { Approvals } from './approvals.js'
import { Bridge } from './bridge.js'
import { createDockerBox, type Box } from './box.js'
import type { ClaudeClient } from './claude.js'
import { loadConfig, type Config } from './config.js'
import { Coll, openDb, type DB } from './db.js'
import { Hub } from './events.js'
import { Loop } from './loop.js'
import { Scheduler } from './scheduler.js'
import { SettingsStore } from './settings.js'
import { Tasks } from './tasks.js'
import { Messages, Transcript } from './transcript.js'

/** Everything wired together. Modules take the parts they need from here. */
export interface Ctx {
  cfg: Config
  db: DB
  audit: Audit
  hub: Hub
  tx: Transcript
  msgs: Messages
  agents: Agents
  settings: SettingsStore
  claude: ClaudeClient
  box: Box
  bridge: Bridge
  approvals: Approvals
  tasks: Tasks
  scheduler: Scheduler
  loop: Loop
  memories: Coll<Memory>
  docs: Coll<LibraryDocument>
}

export function createCtx(o: { claude: ClaudeClient; cfg?: Config; box?: Box }): Ctx {
  const cfg = o.cfg ?? loadConfig()
  const db = openDb(cfg.dataRoot)
  const hub = new Hub()
  const tx = new Transcript(db, hub)
  const ctx = {
    cfg, db, hub, tx,
    audit: new Audit(db, cfg.dataRoot),
    msgs: new Messages(db),
    agents: new Agents(db, hub, tx),
    settings: new SettingsStore(db),
    claude: o.claude,
    box: o.box ?? createDockerBox(cfg.boxImage),
    bridge: new Bridge(db, hub),
    memories: new Coll<Memory>(db, 'memories'),
    docs: new Coll<LibraryDocument>(db, 'documents'),
  } as Ctx
  ctx.approvals = new Approvals(ctx)
  ctx.tasks = new Tasks(ctx)
  ctx.scheduler = new Scheduler(ctx)
  ctx.loop = new Loop(ctx)
  return ctx
}

/** Boot-time recovery: nothing survives a restart mid-run. */
export function recover(ctx: Ctx): void {
  ctx.approvals.recover()
  ctx.tasks.recover()
  ctx.agents.resetStatuses()
  ctx.agents.ensureMain()
  ctx.scheduler.start()
}
