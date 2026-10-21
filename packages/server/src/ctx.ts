import type { Canvas, CanvasVersion, LibraryDocument, Memory } from '@grokbot/protocol'
import { Agents } from './agents.js'
import { Audit } from './audit.js'
import { Approvals } from './approvals.js'
import { Bridge } from './bridge.js'
import { createDockerBox, type Box } from './box.js'
import { withGuards, type ClaudeClient } from './claude.js'
import { loadConfig, type Config } from './config.js'
import { COLLS, Coll, openDb, type DB } from './db.js'
import { Hub } from './events.js'
import { Loop } from './loop.js'
import { migrateCanvas } from './canvas.js'
import { migrateMemory, OptMem } from './memory.js'
import { Outputs } from './outputs.js'
import { BUILTIN } from './plugins/builtin.js'
import { checkDeclarations, Plugins } from './plugins/registry.js'
import type { PluginManifest } from './plugins/types.js'
import { Skills } from './skills.js'
import { Suggestions } from './suggestions.js'
import { Scheduler } from './scheduler.js'
import { SettingsStore } from './settings.js'
import { Tasks } from './tasks.js'
import { errMsg } from './util.js'
import { Usage } from './usage.js'
import { Messages, Transcript } from './transcript.js'

/** Everything wired together. Modules take the parts they need from here. */
export interface Ctx {
  cfg: Config
  db: DB
  audit: Audit
  usage: Usage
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
  plugins: Plugins
  skills: Skills
  outputs: Outputs
  suggestions: Suggestions
  /** Legacy pre-OptMem memories; read only by the one-time migration and the P6 purge. */
  memories: Coll<Memory>
  mem: OptMem
  docs: Coll<LibraryDocument>
  canvases: Coll<Canvas>
  canvasVersions: Coll<CanvasVersion>
  /** A collection a plugin declared in `collections`; throws on any other name. */
  store<T extends object>(name: string): Coll<T>
}

export function createCtx(o: { claude: ClaudeClient; cfg?: Config; box?: Box; plugins?: PluginManifest[] }): Ctx {
  const cfg = o.cfg ?? loadConfig()
  const manifests = [...BUILTIN, ...(o.plugins ?? [])]
  const decl = checkDeclarations(manifests)
  const db = openDb(cfg.dataRoot, decl)
  const hub = new Hub()
  const tx = new Transcript(db, hub)
  const audit = new Audit(db, cfg.dataRoot)
  const settings = new SettingsStore(db)
  const usage = new Usage(db, () => settings.get())
  const ctx = {
    cfg, db, hub, tx, audit, usage, settings,
    msgs: new Messages(db),
    agents: new Agents(db, hub, tx),
    // H1/H7: every model call is budget- and kill-switch-checked here.
    claude: withGuards(o.claude, {
      usage,
      settings: () => settings.get(),
      audit: (k, a, d) => audit.log(k, a, d),
      // Pause routines of the Bot (or all Bots when the total cap is hit). Heartbeats read usage.isPaused().
      onBudgetRefusal: (scope, agentId) => {
        for (const r of ctx.scheduler.list(scope === 'total' ? undefined : agentId)) if (!r.paused) ctx.scheduler.update(r.id, { paused: true })
      },
    }),
    box: o.box ?? createDockerBox(cfg.boxImage),
    bridge: new Bridge(db, hub, { halted: () => settings.get().halted, audit: (k, a, d) => audit.log(k, a, d) }),
    memories: new Coll<Memory>(db, 'memories'),
    mem: new OptMem(db),
    docs: new Coll<LibraryDocument>(db, 'documents'),
    canvases: new Coll<Canvas>(db, 'canvases'),
    canvasVersions: new Coll<CanvasVersion>(db, 'canvas_versions'),
    store: <T extends object>(name: string) => {
      if (!decl.colls.includes(name)) throw new Error(`undeclared collection ${name}`)
      return new Coll<T>(db, name, 'id', decl.colls)
    },
  } as Ctx
  ctx.plugins = new Plugins(ctx)
  for (const m of o.plugins ?? []) ctx.plugins.register(m)
  ctx.skills = new Skills(db, cfg.dataRoot, () => ctx.cfg.claudeSkillsDir)
  ctx.outputs = new Outputs(cfg.dataRoot)
  ctx.suggestions = new Suggestions(ctx)
  ctx.agents.defaultPlugins = () => ctx.plugins.defaultIds()
  ctx.agents.lookup ={ plugin: (id) => !!ctx.plugins.get(id), skill: (n) => ctx.skills.has(n) }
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
  ctx.agents.migratePlugins() // v3 P2
  migrateMemory(ctx)
  migrateCanvas(ctx)
  for (const p of ctx.plugins.list()) {
    try {
      const r = p.migrate?.(ctx)
      if (r) void r.catch((e) => console.error(`[migrate] ${p.id}:`, errMsg(e)))
    } catch (e) {
      console.error(`[migrate] ${p.id}:`, errMsg(e))
    }
  }
  ctx.agents.ensureMain()
  ctx.outputs.sweep() // L3: 7-day expiry
  ctx.scheduler.start()
  ctx.loop.resume() // P6
}
