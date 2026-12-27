import { CODE_ENGINES, CORE_PLUGIN, DEFAULT_PROACTIVITY, isCodeRunsOn, isRunOn, MODES, SURFACES } from '@boathouse/protocol'
import type { Agent, AgentInput, AgentStatus, Proactivity } from '@boathouse/protocol'
import { Coll, kvGet, kvSet, type DB } from './db.js'
import type { Hub } from './events.js'
import type { Transcript } from './transcript.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
import { migrateOpenAi, providerOf } from './providers/models.js'
import { HttpError, uid } from './util.js'

/** The Bot's proactivity settings, defaulted (older Bots have none stored). */
export const proactivityOf = (a: Agent): Proactivity => a.proactivity ?? DEFAULT_PROACTIVITY

const HM = /^([01]\d|2[0-3]):[0-5]\d$/
const hm = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !HM.test(v)) throw new HttpError(400, `${what} must be HH:MM`)
  return v
}
/** P3: validate + normalize an owner-edited proactivity block. Heartbeat interval is at least 30 min. */
function cleanProactivity(p: Proactivity): Proactivity {
  const every = Number(p.heartbeat?.everyMinutes)
  if (!Number.isFinite(every)) throw new HttpError(400, 'heartbeat.everyMinutes must be a number')
  return {
    heartbeat: { enabled: !!p.heartbeat.enabled, everyMinutes: Math.max(30, Math.round(every)), ...(p.heartbeat.decisionsGate ? { decisionsGate: true } : {}) },
    activeHours: p.activeHours ? { start: hm(p.activeHours.start, 'activeHours.start'), end: hm(p.activeHours.end, 'activeHours.end') } : null,
    digestTime: p.digestTime ? hm(p.digestTime, 'digestTime') : null,
  }
}

/** Identity fields (look, role, badge) are stored as given; the logic lives in plugins/agents/botid.ts. Badge 'auto' clears the override. */
function applyIdentity(to: Agent, patch: AgentInput): void {
  for (const k of ['blade', 'role', 'roleBy', 'roleFrom', 'badge', 'avatar', 'avatarBy', 'avatarFrom'] as const) if (patch[k] !== undefined) (to as unknown as Record<string, unknown>)[k] = patch[k]
  if (patch.badge === 'auto') delete to.badge
}

export class Agents {
  private coll: Coll<Agent>
  /** Wired by createCtx: does this plugin id / skill name exist? Without it ids are not checked. */
  lookup?: { plugin(id: string): boolean; skill(name: string): boolean }
  /** Defaults for new Bots (manifests with defaultEnabled). Wired by createCtx. */
  defaultPlugins: () => string[] = () => LEGACY_PLUGINS
  /** Skills a new Bot starts with: every installed one. Wired by createCtx. */
  defaultSkills: () => string[] = () => []
  constructor(private db: DB, private hub: Hub, private tx: Transcript) {
    this.coll = new Coll<Agent>(db, 'agents')
  }

  list = (): Agent[] => this.coll.list()
  get = (id: string): Agent | undefined => this.coll.get(id)

  ensureMain(): Agent {
    const main = this.list().find((a) => a.isMain)
    // Rebrand the stock names only. A name the owner chose stays.
    if (!main) return this.create({ name: 'Tabby' }, true)
    return main.name === 'Grok' || main.name === 'Stroke' || main.name === 'aboathouse' ? this.update(main.id, { name: 'Tabby' }) : main
  }

  create(input: AgentInput, isMain = false): Agent {
    const agent: Agent = {
      id: uid(),
      name: input.name?.trim() || 'New Bot',
      emoji: input.emoji ?? '',
      color: input.color ?? '#8b8b8b',
      instructions: input.instructions ?? '',
      model: input.model || '', // '' = follow Settings.model
      kind: 'bot',
      isMain,
      status: 'idle',
      currentSessionId: uid(),
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
    }
    agent.autoMode = input.autoMode !== false // Auto is the default for new Bots
    agent.plugins = this.cleanPlugins(input.plugins ?? this.defaultPlugins())
    const skills = this.cleanSkills(input.skills ?? this.defaultSkills())
    if (input.skills || skills.length) agent.skills = skills
    agent.proactivity = cleanProactivity(input.proactivity ?? structuredClone(DEFAULT_PROACTIVITY))
    applyIdentity(agent, input)
    if (input.ambition) agent.ambition = input.ambition
    if (isCodeRunsOn(input.codeRunsOn)) agent.codeRunsOn = input.codeRunsOn
    if (input.codingEngine && (CODE_ENGINES as readonly string[]).includes(input.codingEngine)) agent.codingEngine = input.codingEngine
    if (typeof input.codingModel === 'string' && input.codingModel.trim()) agent.codingModel = input.codingModel.trim().slice(0, 120)
    if (input.agentBox) agent.agentBox = input.agentBox
    if (isRunOn(input.runOn)) agent.runOn = input.runOn
    if (input.approvalModes) agent.approvalModes = this.cleanModes(input.approvalModes)
    if (input.capabilities) agent.capabilities = input.capabilities
    this.coll.put(agent)
    this.hub.publish('agent', agent)
    return agent
  }

  update(id: string, patch: AgentInput): Agent {
    const a = this.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    const next: Agent = { ...a }
    if (patch.name !== undefined) next.name = patch.name.trim() || a.name
    if (patch.emoji !== undefined) next.emoji = patch.emoji
    if (patch.color !== undefined) next.color = patch.color
    if (patch.instructions !== undefined) next.instructions = patch.instructions
    if (patch.model !== undefined) next.model = patch.model
    if (patch.runOn !== undefined) isRunOn(patch.runOn) ? (next.runOn = patch.runOn) : delete next.runOn // null = follow Settings.runOn
    if (patch.agentBox !== undefined) patch.agentBox ? (next.agentBox = patch.agentBox) : delete next.agentBox // null/'' = use Settings.agentBox
    if (patch.hidden !== undefined) patch.hidden ? (next.hidden = true) : delete next.hidden
    if (patch.archived !== undefined) patch.archived ? (next.archived = true) : delete next.archived
    if (patch.pauseBotMessages !== undefined) patch.pauseBotMessages ? (next.pauseBotMessages = true) : delete next.pauseBotMessages
    if (patch.markedUnread !== undefined) patch.markedUnread ? (next.markedUnread = true) : delete next.markedUnread
    if (patch.context !== undefined) next.context = patch.context
    if (patch.capabilities !== undefined) next.capabilities = patch.capabilities
    if (a.kind === 'bot') applyIdentity(next, patch)
    if (patch.approvalModes !== undefined) next.approvalModes = this.cleanModes(patch.approvalModes)
    if (patch.proactivity !== undefined) next.proactivity = cleanProactivity(patch.proactivity)
    if (patch.ambition !== undefined) next.ambition = patch.ambition
    if (patch.planMode !== undefined) patch.planMode ? (next.planMode = true) : delete next.planMode
    if (patch.codingEngine !== undefined) patch.codingEngine && (CODE_ENGINES as readonly string[]).includes(patch.codingEngine) ? (next.codingEngine = patch.codingEngine) : delete next.codingEngine // '' = the global default
    if (patch.codingModel !== undefined) typeof patch.codingModel === 'string' && patch.codingModel.trim() ? (next.codingModel = patch.codingModel.trim().slice(0, 120)) : delete next.codingModel // '' = the engine's own default
    if (patch.codeRunsOn !== undefined) isCodeRunsOn(patch.codeRunsOn) ? (next.codeRunsOn = patch.codeRunsOn) : delete next.codeRunsOn // unset = the server's default (its sandbox on a Mac, the Bot's computer elsewhere)
    if (patch.autoMode !== undefined) next.autoMode = !!patch.autoMode // explicit false = the owner chose Normal; the migration and fresh() keep it
    if (patch.skipPermissions !== undefined) patch.skipPermissions ? (next.skipPermissions = true) : delete next.skipPermissions
    // An old client flipping Skip/Auto alone keeps the chat level honest: Skip is 'high', anything else drops the override.
    if (patch.autonomy !== undefined) {
      if (next.autoBase === undefined) next.autoBase = a.autoMode !== false
      next.autonomy = patch.autonomy
      if (patch.lasting && !patch.skipPermissions) { next.autonomyBase = patch.autonomy; next.autoBase = next.autoMode !== false } // Bot settings: this is the Bot's own value, not a per-chat pick
    }
    else if (patch.skipPermissions !== undefined || patch.autoMode !== undefined) next.skipPermissions ? (next.autonomy = 'high') : delete next.autonomy
    if (patch.allowTools !== undefined) patch.allowTools.length ? (next.allowTools = [...new Set(patch.allowTools)].sort()) : delete next.allowTools
    if (patch.plugins !== undefined) {
      next.plugins = this.cleanPlugins(patch.plugins, a.plugins)
      const off = a.pluginsOff?.filter((p) => !next.plugins!.includes(p)) // turned on again by anyone: no longer "off"
      off?.length ? (next.pluginsOff = off) : delete next.pluginsOff
    }
    if (patch.skills !== undefined) next.skills = this.cleanSkills(patch.skills)
    this.coll.put(next)
    this.hub.publish('agent', next)
    return next
  }

  /** The owner turned these off for this Bot: a connection made again later does not come back on. */
  switchedOff(id: string, plugins: string[]): void {
    const a = this.get(id)
    if (!a || !plugins.length) return
    const next = { ...a, pluginsOff: [...new Set([...(a.pluginsOff ?? []), ...plugins])] }
    this.coll.put(next)
    this.hub.publish('agent', next)
  }

  /** Per-surface "always" resolution. */
  setMode(id: string, surface: (typeof SURFACES)[number], mode: (typeof MODES)[number]): void {
    const a = this.get(id)
    if (a) this.update(id, { approvalModes: { ...a.approvalModes, [surface]: mode } })
  }

  /** "Always allow <tool>" on an approval card: a standing grant for this Bot only. */
  grantTool(id: string, tool: string): void {
    const a = this.get(id)
    if (a) this.update(id, { allowTools: [...(a.allowTools ?? []), tool] })
  }

  /** The owner (or another Bot) used this Bot just now: feeds the rail's Recent / Bench split. Used again = off the Bench. */
  touch(id: string, now = Date.now()): void {
    const a = this.get(id)
    if (!a || (a.lastActiveAt && now - a.lastActiveAt < 60_000 && !a.archived)) return
    a.lastActiveAt = now
    delete a.archived
    this.coll.put(a)
    this.hub.publish('agent', a)
  }

  setStatus(id: string, status: AgentStatus): void {
    const a = this.get(id)
    if (!a || a.status === status) return
    a.status = status
    if (status === 'idle') delete a.watching
    this.coll.put(a)
    this.hub.publish('agent', a)
  }

  /** The turn's only calls in flight are waits (ToolDef.watches): the line to show, or undefined when it is working again. */
  setWatching(id: string, line: string | undefined): void {
    const a = this.get(id)
    if (!a || a.watching === line) return
    if (line) a.watching = line
    else delete a.watching
    this.coll.put(a)
    this.hub.publish('agent', a)
  }

  setAnswering(id: string, messageId: string, on: boolean): void {
    const a = this.get(id)
    if (!a) return
    const cur = a.answering ?? []
    if (cur.includes(messageId) === on) return
    const next = on ? [...cur, messageId] : cur.filter((x) => x !== messageId)
    a.answering = next.length ? next : undefined
    this.coll.put(a)
    this.hub.publish('agent', a)
  }

  /** P3: heartbeat status tick. */
  setHeartbeat(id: string, at: number): void {
    const a = this.get(id)
    if (!a) return
    a.lastHeartbeatAt = at
    this.coll.put(a)
    this.hub.publish('agent', a)
  }

  /** Session rotation primitive (a new session id, old transcript kept). No route reaches it: a Bot has one chat, and Start fresh (plugins/botthreads) keeps the session. Tests use it to get a clean session. */
  fresh(id: string, notice = 'Started a fresh conversation'): Agent {
    const a = this.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    this.open(a, uid())
    this.coll.put(a)
    this.tx.add(a.id, a.currentSessionId, { kind: 'notice', text: notice })
    this.hub.publish('agent', a)
    return a
  }

  /** Per-chat modes never carry into another chat. */
  private open(a: Agent, sessionId: string): void {
    a.currentSessionId = sessionId
    this.dropModes(a)
  }
  private dropModes(a: Agent): void {
    delete a.planMode // plan mode never carries into a new chat
    if (a.skipPermissions) return // Skip is the owner's setting: only an owner PATCH (audited) turns it off, never a restart, new chat or Start fresh
    if (a.autonomyBase) a.autonomy = a.autonomyBase; else delete a.autonomy
    a.autoMode = a.autoBase ?? a.autoMode !== false // a per-chat pick (Ask, Act, Skip) flips the flag as a side effect: the Bot's own value comes back; an explicit Normal stays
    delete a.autoBase
  }
  /** Start fresh: the same per-chat modes reset as for a new chat, on the same session. */
  resetModes(id: string): Agent {
    const a = this.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    this.dropModes(a)
    this.coll.put(a)
    this.hub.publish('agent', a)
    return a
  }

  /** Open a chat this Bot already has (the transcript keeps it as it was). */
  switchTo(id: string, sessionId: string): Agent {
    const a = this.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    if (a.currentSessionId === sessionId) return a
    this.open(a, sessionId)
    this.coll.put(a)
    this.hub.publish('agent', a)
    return a
  }

  remove(id: string): void {
    const a = this.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    if (a.isMain) throw new HttpError(400, 'The main Bot cannot be deleted')
    this.coll.del(id)
    this.tx.removeAgent(id)
  }

  /** P2: Bots from before plugins existed get exactly what they had (core + the built-ins). */
  migratePlugins(): void {
    for (const a of this.list()) {
      if (a.plugins) continue
      a.plugins = [...LEGACY_PLUGINS]
      this.coll.put(a)
    }
  }

  /** One-time: Bots from before autoMode existed (key absent) get Auto; an explicit false is the owner's Normal. */
  migrateAutoMode(): void {
    if (kvGet(this.db, 'migrated:autoMode')) return
    for (const a of this.list()) if (a.kind === 'bot' && a.autoMode === undefined) this.coll.put({ ...a, autoMode: true })
    kvSet(this.db, 'migrated:autoMode', '1')
  }

  /** Boot-time, idempotent: a Bot on an OpenAI model that is no longer offered moves to the OpenAI default; still-listed models are kept. */
  migrateModels(): void {
    for (const a of this.list()) {
      if (!a.model) continue
      const m = migrateOpenAi(a.model)
      if (m !== a.model && providerOf(a.model) === 'openai') this.coll.put({ ...a, model: m })
    }
  }

  /** An id the Bot already stores is let through even if its plugin is gone, so one stale id never blocks saving the rest of the list; adding a new unknown id still 400s. */
  private cleanPlugins(ids: string[], stored: readonly string[] = []): string[] {
    for (const id of ids) if (this.lookup && !this.lookup.plugin(id) && !stored.includes(id)) throw new HttpError(400, `Unknown plugin "${id}"`)
    return [CORE_PLUGIN, ...new Set(ids.filter((i) => i !== CORE_PLUGIN))]
  }
  private cleanSkills(names: string[]): string[] {
    for (const n of names) if (this.lookup && !this.lookup.skill(n)) throw new HttpError(400, `Unknown skill "${n}"`)
    return [...new Set(names)]
  }

  resetStatuses(): void {
    for (const a of this.list()) { this.setStatus(a.id, 'idle'); this.setWatching(a.id, undefined); for (const m of a.answering ?? []) this.setAnswering(a.id, m, false) } // a crash leaves no turn running
  }


  private cleanModes(m: NonNullable<AgentInput['approvalModes']>): Agent['approvalModes'] {
    const out: NonNullable<Agent['approvalModes']> = {}
    for (const s of SURFACES) {
      const v = m[s]
      if (v) {
        if (!MODES.includes(v)) throw new HttpError(400, `Invalid mode for ${s}`)
        out[s] = v
      }
    }
    return out
  }
}
