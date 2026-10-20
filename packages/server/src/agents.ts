import { MODES, SURFACES } from '@grokbot/protocol'
import type { Agent, AgentInput, AgentStatus } from '@grokbot/protocol'
import { Coll, type DB } from './db.js'
import type { Hub } from './events.js'
import type { Transcript } from './transcript.js'
import { HttpError, uid } from './util.js'

export class Agents {
  private coll: Coll<Agent>
  constructor(db: DB, private hub: Hub, private tx: Transcript) {
    this.coll = new Coll<Agent>(db, 'agents')
  }

  list = (): Agent[] => this.coll.list()
  get = (id: string): Agent | undefined => this.coll.get(id)

  ensureMain(): Agent {
    const main = this.list().find((a) => a.isMain)
    return main ?? this.create({ name: 'Grok', emoji: '🤖' }, true)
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
    if (input.approvalModes) agent.approvalModes = this.cleanModes(input.approvalModes)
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
    if (patch.approvalModes !== undefined) next.approvalModes = this.cleanModes(patch.approvalModes)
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

  /** New session; the old transcript stays visible. */
  fresh(id: string): Agent {
    const a = this.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    a.currentSessionId = uid()
    this.coll.put(a)
    this.tx.add(a.id, a.currentSessionId, { kind: 'notice', text: 'Started a fresh conversation' })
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
