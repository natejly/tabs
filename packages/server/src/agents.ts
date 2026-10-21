import { CORE_PLUGIN, DEFAULT_PROACTIVITY, MODES, SURFACES } from '@grokbot/protocol'
import type { Agent, AgentInput, AgentStatus, Proactivity } from '@grokbot/protocol'
import { Coll, type DB } from './db.js'
import type { Hub } from './events.js'
import type { Transcript } from './transcript.js'
import { LEGACY_PLUGINS } from './plugins/builtin.js'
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
    heartbeat: { enabled: !!p.heartbeat.enabled, everyMinutes: Math.max(30, Math.round(every)) },
    activeHours: p.activeHours ? { start: hm(p.activeHours.start, 'activeHours.start'), end: hm(p.activeHours.end, 'activeHours.end') } : null,
    digestTime: p.digestTime ? hm(p.digestTime, 'digestTime') : null,
  }
}

/** Identity fields (look, role, badge) are stored as given; the logic lives in plugins/agents/botid.ts. Badge 'auto' clears the override. */
function applyIdentity(to: Agent, patch: AgentInput): void {
  for (const k of ['blade', 'role', 'roleBy', 'roleFrom', 'badge'] as const) if (patch[k] !== undefined) (to as unknown as Record<string, unknown>)[k] = patch[k]
  if (patch.badge === 'auto') delete to.badge
}

export class Agents {
  private coll: Coll<Agent>
  /** Wired by createCtx: does this plugin id / skill name exist? Without it ids are not checked. */
  lookup?: { plugin(id: string): boolean; skill(name: string): boolean }
  /** Defaults for new Bots (manifests with defaultEnabled). Wired by createCtx. */
  defaultPlugins: () => string[] = () => LEGACY_PLUGINS
  constructor(db: DB, private hub: Hub, private tx: Transcript) {
    this.coll = new Coll<Agent>(db, 'agents')
  }

  list = (): Agent[] => this.coll.list()
  get = (id: string): Agent | undefined => this.coll.get(id)

  ensureMain(): Agent {
    const main = this.list().find((a) => a.isMain)
    if (main && (main.name === 'Grok' || main.name === 'Stroke')) return this.update(main.id, { name: 'Boathouse' }) // rebrand migration; owner-chosen names untouched
    return main ?? this.create({ name: 'Boathouse', emoji: '🤖' }, true)
  }

  create(input: AgentInput, isMain = false): Agent {
    const kind = input.kind ?? 'bot'
    const members = input.memberAgentIds ?? []
    if (kind === 'room') this.checkMembers(members)
    const agent: Agent = {
      id: uid(),
      name: input.name?.trim() || (kind === 'room' ? 'Group chat' : 'New Bot'),
      emoji: input.emoji ?? (kind === 'room' ? '💬' : '🤖'),
      color: input.color ?? '#8b8b8b',
      instructions: input.instructions ?? '',
      model: input.model || '', // '' = follow Settings.model
      kind,
      memberAgentIds: kind === 'room' ? members : [],
      isMain,
      status: 'idle',
      currentSessionId: uid(),
      createdAt: Date.now(),
    }
    if (kind === 'bot') agent.plugins = this.cleanPlugins(input.plugins ?? this.defaultPlugins())
    if (kind === 'bot' && input.skills) agent.skills = this.cleanSkills(input.skills)
    if (kind === 'bot') agent.proactivity = cleanProactivity(input.proactivity ?? structuredClone(DEFAULT_PROACTIVITY))
    if (kind === 'bot') applyIdentity(agent, input)
    if (input.sectionId) agent.sectionId = input.sectionId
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
    if (patch.sectionId !== undefined) patch.sectionId === null ? delete next.sectionId : (next.sectionId = patch.sectionId)
    if (patch.hidden !== undefined) patch.hidden ? (next.hidden = true) : delete next.hidden
    if (patch.markedUnread !== undefined) patch.markedUnread ? (next.markedUnread = true) : delete next.markedUnread
    if (patch.context !== undefined) next.context = patch.context
    if (patch.capabilities !== undefined) next.capabilities = patch.capabilities
    if (a.kind === 'bot') applyIdentity(next, patch)
    if (patch.approvalModes !== undefined) next.approvalModes = this.cleanModes(patch.approvalModes)
    if (patch.proactivity !== undefined && a.kind === 'bot') next.proactivity = cleanProactivity(patch.proactivity)
    if (patch.plugins !== undefined && a.kind === 'bot') next.plugins = this.cleanPlugins(patch.plugins)
    if (patch.skills !== undefined && a.kind === 'bot') next.skills = this.cleanSkills(patch.skills)
    if (patch.memberAgentIds !== undefined && a.kind === 'room') {
      this.checkMembers(patch.memberAgentIds)
      next.memberAgentIds = patch.memberAgentIds
    }
    this.coll.put(next)
    this.hub.publish('agent', next)
    return next
  }

  /** Per-surface "always" resolution. */
  setMode(id: string, surface: (typeof SURFACES)[number], mode: (typeof MODES)[number]): void {
    const a = this.get(id)
    if (a) this.update(id, { approvalModes: { ...a.approvalModes, [surface]: mode } })
  }

  setStatus(id: string, status: AgentStatus): void {
    const a = this.get(id)
    if (!a || a.status === status) return
    a.status = status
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

  /** New session; the old transcript stays visible. */
  fresh(id: string, notice = 'Started a fresh conversation'): Agent {
    const a = this.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    a.currentSessionId = uid()
    this.coll.put(a)
    this.tx.add(a.id, a.currentSessionId, { kind: 'notice', text: notice })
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
      if (a.kind !== 'bot' || a.plugins) continue
      a.plugins = [...LEGACY_PLUGINS]
      this.coll.put(a)
    }
  }

  private cleanPlugins(ids: string[]): string[] {
    for (const id of ids) if (this.lookup && !this.lookup.plugin(id)) throw new HttpError(400, `Unknown plugin "${id}"`)
    return [CORE_PLUGIN, ...new Set(ids.filter((i) => i !== CORE_PLUGIN))]
  }
  private cleanSkills(names: string[]): string[] {
    for (const n of names) if (this.lookup && !this.lookup.skill(n)) throw new HttpError(400, `Unknown skill "${n}"`)
    return [...new Set(names)]
  }

  resetStatuses(): void {
    for (const a of this.list()) this.setStatus(a.id, 'idle')
  }

  private checkMembers(ids: string[]): void {
    for (const m of ids) {
      const a = this.get(m)
      if (!a || a.kind !== 'bot') throw new HttpError(400, `Room member ${m} is not a Bot`)
    }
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
