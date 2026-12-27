import { msgOf } from '@boathouse/protocol'
import { Agents } from './agents.js'
import { emitNotice } from './notices.js'
import { Audit } from './audit.js'
import { Approvals } from './approvals.js'
import { makeGate, type Gate } from './gatectx.js'
import { BootState, inTime, onHold, waitOutHold } from './bootstate.js'
import { Bridge } from './bridge.js'
import { withGuards, type ClaudeClient } from './claude.js'
import { describeModel, isBuiltin, splitModel } from './providers/models.js'
import { loadConfig, type Config } from './config.js'
import { COLLS, Coll, damagedError, isDamaged, openDb, type DB } from './db.js'
import { Hub } from './events.js'
import { Inbox } from './inbox.js'
import { Loop } from './loop.js'
import { Outputs } from './outputs.js'
import { BUILTIN, SLOT_DEFAULTS, SLOT_DYNAMIC } from './plugins/builtin.js'
import { checkDeclarations, Plugins } from './plugins/registry.js'
import type { PluginManifest } from './plugins/types.js'
import type { VaultHooks } from './tools/types.js'
import { Slots } from './slots.js'
import type { SlotId } from '@boathouse/protocol'
import { Skills } from './skills.js'
import { Suggestions } from './suggestions.js'
import { initErrors } from './errors.js'
import { initLog, log } from './log.js'
import { Trace } from './trace.js'
import { Triggers } from './plugins/routines/triggers.js'
import { Scheduler } from './scheduler.js'
import { SettingsStore } from './settings.js'
import { Tasks } from './tasks.js'
import { errMsg } from './util.js'
import { Usage } from './usage.js'
import { Messages, Transcript } from './transcript.js'

/** Everything wired together. Modules take the parts they need from here. */
export interface Ctx {
  cfg: Config
  /** How far the start got, and whether new work may begin. */
  boot: BootState
  db: DB
  audit: Audit
  usage: Usage
  hub: Hub
  tx: Transcript
  msgs: Messages
  agents: Agents
  settings: SettingsStore
  claude: ClaudeClient
  bridge: Bridge
  approvals: Approvals
  /** Narrow gate slice for plugins declaring the 'gate' capability (gatectx.ts); `approvals` itself is kernel-only. */
  gate: Gate
  tasks: Tasks
  scheduler: Scheduler
  /** Fires routines for every trigger kind; plugins emit events with `ctx.triggers.forPlugin(id).fire(...)`. */
  triggers: Triggers
  loop: Loop
  plugins: Plugins
  slots: Slots
  skills: Skills
  outputs: Outputs
  suggestions: Suggestions
  trace: Trace
  inbox: Inbox
  /** Installed by the vault plugin at boot. */
  vault?: VaultHooks
  /** A collection a plugin declared in `collections`; throws on any other name. */
  store<T extends object>(name: string): Coll<T>
}

/** One chat line per turn (the turn's abort signal; without one, per Bot and minute) when the fallback model answered. */
function fallbackNotice(get: () => Ctx): NonNullable<Parameters<typeof withGuards>[1]['onFallback']> {
  const done = new WeakSet<AbortSignal>()
  const recent = new Map<string, number>()
  return ({ agentId, signal, from, to }) => {
    const ctx = get()
    const agent = agentId ? ctx.agents.get(agentId) : undefined
    if (!agent) return
    if (signal) { if (done.has(signal)) return; done.add(signal) } else { const k = agent.id, now = Date.now(); if (now - (recent.get(k) ?? 0) < 60_000) return; recent.set(k, now) }
    const label = (m: string) => { const s = splitModel(m); return (isBuiltin(s.provider) && describeModel(s.provider, s.id)?.label) || s.id }
    emitNotice(ctx, agent.id, agent.currentSessionId, msgOf('{from} was unavailable, so this reply used {to}.', { from: label(from), to: label(to) }))
  }
}

export function createCtx(o: { claude: ClaudeClient; cfg?: Config; plugins?: PluginManifest[]; slotDefaults?: Partial<Record<SlotId, string>>; /** Test seam: plugin ids added to every new Bot's defaults (production has Bot computers off by default). */ extraDefaults?: string[]; /** Test seam: the rule for what a new Bot gets, in place of "everything" (see `Plugins.defaultRule`). */ defaultRule?: (m: PluginManifest) => boolean }): Ctx {
  const cfg = o.cfg ?? loadConfig()
  initLog(cfg.dataRoot)
  initErrors(cfg.dataRoot)
  const manifests = [...BUILTIN, ...(o.plugins ?? [])]
  const decl = checkDeclarations(manifests)
  const db = openDb(cfg.dataRoot, decl, undefined, { required: cfg.requireData, stopOnDamage: cfg.dbCorrupt === 'stop' })
  const hub = new Hub()
  const tx = new Transcript(db, hub)
  const audit = new Audit(db, cfg.dataRoot)
  const settings = new SettingsStore(db, undefined, cfg.dataRoot)
  const usage = new Usage(db, () => settings.get())
  const trace = new Trace(cfg.dataRoot)
  const stores = new Map<string, Coll<object>>()
  const ctx = {
    cfg, db, hub, tx, audit, usage, settings, trace,
    boot: new BootState(),
    msgs: new Messages(db),
    agents: new Agents(db, hub, tx),
    // Every model call is kill-switch-checked and recorded here.
    claude: withGuards(o.claude, {
      usage,
      settings: () => settings.get(),
      onHold: () => ctx.boot.quiet && ctx.boot.phase !== 'stopping', // a stop lets running turns finish, and they need the model
      trace: (row) => trace.event(row),
      onFallback: fallbackNotice(() => ctx),
    }),
    bridge: new Bridge(db, hub, { halted: () => settings.get().halted, audit: (k, a, d) => audit.log(k, a, d) }),
    store: <T extends object>(name: string) => {
      if (!decl.colls.includes(name)) throw new Error(`undeclared collection ${name}`)
      let s = stores.get(name)
      if (!s) stores.set(name, (s = new Coll<T>(db, name, 'id', decl.colls)))
      return s as Coll<T>
    },
  } as Ctx
  ctx.plugins = new Plugins(ctx)
  ctx.plugins.extraDefaults = o.extraDefaults ?? []
  ctx.plugins.defaultRule = o.defaultRule
  tx.cardOf = (pluginId, type, data, state) => ctx.plugins.get(pluginId)?.cards?.[type]?.model(data, state)
  for (const m of o.plugins ?? []) ctx.plugins.register(m)
  settings.registerPluginSchemas(ctx.plugins.list()) // before any plugin migrate
  settings.onChange = (s) => ctx.hub.publish('settings', s)
  ctx.slots = new Slots(ctx, { ...SLOT_DEFAULTS, ...o.slotDefaults }, Object.fromEntries(Object.entries(SLOT_DYNAMIC).filter(([k]) => !o.slotDefaults?.[k as SlotId])))
  ctx.skills = new Skills(db, cfg.dataRoot, () => ctx.cfg.claudeSkillsDir)
  ctx.outputs = new Outputs(cfg.dataRoot)
  ctx.suggestions = new Suggestions(ctx)
  ctx.inbox = new Inbox(ctx)
  ctx.agents.defaultPlugins = () => ctx.plugins.defaultIds()
  ctx.agents.defaultSkills = () => ctx.skills.list().map((s) => s.name)
  settings.lockedOn = () => ctx.plugins.list().filter((m) => m.partOfCore || m.alwaysOn).map((m) => m.id)
  ctx.agents.lookup ={ plugin: (id) => !!ctx.plugins.get(id), skill: (n) => ctx.skills.has(n) }
  ctx.approvals = new Approvals(ctx)
  ctx.gate = makeGate(ctx)
  ctx.tasks = new Tasks(ctx)
  ctx.triggers = new Triggers(ctx)
  ctx.scheduler = new Scheduler(ctx)
  ctx.loop = new Loop(ctx)
  return ctx
}

/** BOATHOUSE_DB_CORRUPT=stop: damage found after the database opened ends the start too, instead of being logged and lived with. */
function stopIfDamaged(ctx: Ctx, e: unknown): void {
  if (ctx.cfg.dbCorrupt === 'stop' && isDamaged(e)) throw damagedError(ctx.cfg.dataRoot, e)
}

/** Brings stored data up to this version: core's own first, then each plugin's. Starts nothing. */
export async function migrateAll(ctx: Ctx): Promise<void> {
  ctx.agents.migratePlugins() // v3 P2
  ctx.agents.migrateAutoMode()
  ctx.agents.migrateModels()
  ctx.settings.migrateOpenAiModels()
  for (const p of ctx.plugins.list()) {
    try {
      await inTime(p.migrate?.(ctx)) // a hung migrate would keep /health from ever answering; hooks are idempotent and re-run next boot
    } catch (e) {
      stopIfDamaged(ctx, e)
      ctx.boot.failedMigrations.push({ plugin: p.id, error: errMsg(e) })
      log.error('migrate', `[migrate] ${p.id}:`, { extra: errMsg(e) })
    }
  }
  ctx.plugins.syncInstalled() // installed apps default to on for every Bot
}

/** Boot-time recovery. In-process work does not survive; a job with a live pid is reattached. `onWait`: called when the hold file stops the start, right before it waits. */
export async function recover(ctx: Ctx, onWait?: () => void): Promise<void> {
  const { boot } = ctx
  const hold = () => { boot.quiet = true; ctx.tasks.stop() } // the task sweep looks into computers and starts turns
  if (onHold(ctx.cfg)) hold()
  // A side turn that died with the process leaves ~p rows nobody will fold back: drop them and tell the chat.
  for (const { session_id } of ctx.db.prepare("SELECT DISTINCT session_id FROM messages WHERE session_id LIKE '%~p%'").all() as { session_id: string }[]) {
    const main = session_id.slice(0, session_id.indexOf('~p'))
    const a = ctx.agents.list().find((x) => x.currentSessionId === main)
    if (a) ctx.tx.add(a.id, main, { kind: 'assistant_text', text: 'A side request was interrupted by a restart. Send it again if you still need it.', streaming: false })
  }
  ctx.db.prepare("DELETE FROM messages WHERE session_id LIKE '%~p%'").run()
  // Each step guarded: one bad row (a disk-full day) must not crash-loop the server before it can serve /health.
  const step = (name: string, fn: () => void) => { try { fn() } catch (e) { stopIfDamaged(ctx, e); log.error('recover', `[recover] ${name}:`, { extra: errMsg(e) }) } }
  step('closeStreaming', () => ctx.tx.closeStreaming())
  step('approvals', () => ctx.approvals.recover())
  const openResumes = ctx.loop.holdResumes()
  step('loop.resume', () => ctx.loop.resume()) // P6; runs first, before tasks.recover or catch-up routines can start a fresh Run, which would drop the persisted queue and the interrupted-turn marker
  step('tasks', () => ctx.tasks.recover())
  ctx.agents.resetStatuses()
  boot.to('migrating')
  await migrateAll(ctx)
  if (boot.quiet || onHold(ctx.cfg)) {
    hold()
    onWait?.()
    await waitOutHold(ctx)
    ctx.tasks.startSweep()
  }
  try { ctx.plugins.start() } finally { openResumes() } // a plugin's model client exists from here on, so resumed turns may call the model
  ctx.inbox.reconcile() // after start: sources have settled, re-publish what still waits and drop the stale
  ctx.agents.ensureMain()
  for (const p of ctx.plugins.list()) {
    try { p.booted?.(ctx) } catch (e) { log.error('booted', `[booted] ${p.id}:`, { extra: errMsg(e) }) }
  }
  ctx.outputs.sweep() // L3: 7-day expiry
  step('scheduler', () => ctx.scheduler.start()) // one bad routine row or a full disk must not stop the server from listening
  boot.to('running')
}
