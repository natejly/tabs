import type { BotFrom, Crew, CrewFloor, Entry, MentionChip } from '@grokbot/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import type { Target, ToolDef } from '../../tools/types.js'
import { completeExchange } from '../agents/exchange.js'
import { mentionedIds } from './mentions.js'
import { pickSpeakers, type Candidate } from './router.js'

/** The brakes. Enforced here, never by the model. Tests shrink them. */
export const LIMITS = { botMsgs: 8, perBot: 3, ms: 300_000, parallel: 2, routerUsd: 0.0005 }
export const PAUSED_NOTICE = 'Crew paused. Say continue to keep going.'
export const BUDGET_NOTICE = 'Crew paused (budget). Say continue.'

/** What Bot-started floors spent, per crew, over the last hour. In memory: a restart resets it (ponytail: persist in kv if restarts matter). */
const spend = new WeakMap<Ctx, { at: number; crewId: string; usd: number }[]>()
const HOUR = 3_600_000
export function botSpent(ctx: Ctx, crewId?: string, now = Date.now()): number {
  const l = (spend.get(ctx) ?? []).filter((s) => now - s.at < HOUR)
  spend.set(ctx, l)
  return l.filter((s) => !crewId || s.crewId === crewId).reduce((n, s) => n + s.usd, 0)
}

/** What the floor knows about one message in the thread. */
export interface FloorMsg { id: string; by: 'owner' | string; text: string; chips?: MentionChip[]; /** A Bot wrote into the crew (message_bot): if it asked for a reply, the thread's answer goes back when the floor ends. */ from?: BotFrom; /** Untrusted sources the sending Bot's turn had read: every turn in this floor starts tainted. */ taint?: string[] }

export const roleOf = (a: { role?: string; instructions: string }): string => (a.role || a.instructions.split('\n').find((l) => l.trim()) || '').trim().slice(0, 100)

const passTool = (flag: { passed: boolean }): ToolDef => ({
  name: 'pass',
  description: 'Say nothing this time: you have nothing new to add. Nothing is shown in the thread.',
  properties: {},
  required: [],
  endsTurn: true,
  summary: () => 'Pass',
  async run() { flag.passed = true; return 'Passed.' },
})

const clip = (s: string, n = 2000) => (s.length > n ? `${s.slice(0, n)}…` : s)

/** One owner message's run of the thread: who speaks, in what order, until nobody has anything to add or a brake trips. */
export class Floor {
  readonly ac = new AbortController()
  readonly done: Promise<void>
  private running = new Map<string, Promise<void>>()
  private queue: string[] = []
  /** Forced speakers (tagged) who have not had the floor yet, in mention order. */
  private owed: string[] = []
  private everyoneDone = new Set<string>()
  private events: (() => Promise<void>)[] = []
  private wake?: () => void
  private posted = 0
  private perBot = new Map<string, number>()
  private passes = 0
  private cost = 0
  /** A Bot wrote into an idle crew: the owner's per-message brake does not apply, the hourly Bot caps do. */
  private botStarted: boolean
  private brake?: string
  private thinking = new Set<string>()
  private said: { id: string; name: string; text: string }[] = []
  /** Bot messages that opened or joined this floor and want an answer. */
  private froms: BotFrom[] = []
  /** The longest Bot-to-Bot chain that reached this floor: a message_bot from a member turn here continues it, never restarts at 1. */
  private hop = 0
  /** Untrusted sources any turn here (or a message that opened it) had read: later turns start tainted, and so does the reply. */
  private taint = new Set<string>()
  /** Whose request a queued Bot answers: the owner's own message ('user'), or a crewmate / another Bot's ('agent': unattended, never owner authority). */
  private cause = new Map<string, 'user' | 'agent'>()

  constructor(private ctx: Ctx, readonly crew: Crew, first: FloorMsg) {
    this.botStarted = first.by !== 'owner'
    this.done = this.run(first).finally(() => {
      this.thinking.clear()
      this.publish()
    })
  }

  /** Another message arrived while the floor is open (a Bot wrote into the crew): evaluate it like any other. */
  inject(m: FloorMsg): void {
    this.absorb(m)
    this.events.push(() => this.evaluate(m))
    this.wake?.()
  }
  private absorb(m: FloorMsg): void {
    if (m.from) { this.froms.push(m.from); this.hop = Math.max(this.hop, m.from.hop) }
    for (const s of m.taint ?? []) this.taint.add(s)
  }
  stop(): void {
    this.ac.abort()
    this.wake?.()
  }
  get active(): boolean { return !this.ac.signal.aborted }

  state(): CrewFloor {
    return { crewId: this.crew.id, running: this.running.size > 0 || (!this.ac.signal.aborted && this.queue.length > 0), thinking: [...this.thinking], ...(this.brake ? { paused: this.brake } : {}) }
  }
  private publish(): void {
    this.ctx.hub.publish('crewfloor', this.state())
  }

  private members(): { id: string; name: string; role: string }[] {
    const crew = this.ctx.store<Crew>('crews').get(this.crew.id) ?? this.crew
    return crew.memberIds.flatMap((id) => {
      const a = this.ctx.agents.get(id)
      return a && !a.archived ? [{ id, name: a.name, role: roleOf(a) }] : []
    })
  }
  private eligible(id: string): boolean {
    return !this.running.has(id) && (this.perBot.get(id) ?? 0) < LIMITS.perBot && this.members().some((m) => m.id === id)
  }
  private tripped(): string | undefined {
    if (this.brake) return this.brake
    const cap = this.ctx.settings.get().crew.costCapUsd
    if (!this.botStarted && this.cost >= cap) return this.trip('cost')
    const { botHourlyUsd, botGlobalHourlyUsd } = this.ctx.settings.get().crew
    if (this.botStarted && (botSpent(this.ctx, this.crew.id) >= botHourlyUsd || botSpent(this.ctx) >= botGlobalHourlyUsd)) return this.trip('budget')
    return undefined
  }
  private charge(usd: number): void {
    this.cost += usd
    if (this.botStarted) spend.set(this.ctx, [...(spend.get(this.ctx) ?? []), { at: Date.now(), crewId: this.crew.id, usd }])
  }
  private trip(why: string): string {
    this.brake ??= why
    this.ctx.audit.log('crew_brake', undefined, { crewId: this.crew.id, why, posted: this.posted, usd: this.cost })
    this.ac.abort()
    return this.brake
  }

  private async run(first: FloorMsg): Promise<void> {
    const { ctx, crew } = this
    this.absorb(first)
    const timer = setTimeout(() => { this.trip('time'); this.wake?.() }, LIMITS.ms)
    timer.unref?.()
    try {
      await this.evaluate(first)
      for (;;) {
        if (this.ac.signal.aborted || this.tripped()) break
        this.launch()
        if (!this.running.size && !this.queue.length && !this.events.length) break
        if (!this.events.length) await new Promise<void>((r) => (this.wake = r))
        this.wake = undefined
        while (this.events.length && !this.ac.signal.aborted) await this.events.shift()!()
      }
      await Promise.allSettled([...this.running.values()])
    } finally {
      clearTimeout(timer)
      // A brake (not the owner's Stop) leaves a quiet note; the thread keeps its place for "continue".
      if (this.brake) ctx.tx.add(crew.id, crew.threadSessionId, { kind: 'notice', text: this.brake === 'budget' ? BUDGET_NOTICE : PAUSED_NOTICE })
      if (this.brake === 'budget') this.toInbox()
      for (const f of this.froms) completeExchange(ctx, f, { id: crew.id, name: crew.name }, this.said.map((p) => `${p.name}: ${p.text}`).join('\n\n'), this.said, [...this.taint])
    }
  }

  /** Tell the owner through the Agent inbox, when that plugin hook is installed. */
  private toInbox(): void {
    const inbox = (this.ctx as { inbox?: { publish?(p: Record<string, unknown>): unknown } }).inbox
    inbox?.publish?.({
      id: `crew-budget:${this.crew.id}`, pluginId: 'crew', agentId: this.crew.memberIds[0] ?? this.crew.id, crewId: this.crew.id, kind: 'info',
      title: `${this.crew.name} paused (budget)`, summary: 'Bots talking to this crew reached the hourly spending cap. Say continue in the crew thread to resume.',
      actionable: false, href: `chat/${this.crew.id}`,
    })
  }

  /** Decide who may speak after message `m`: forced tags first, else the router. A pick the caps refuse trips the brake. */
  private async evaluate(m: FloorMsg): Promise<void> {
    const mem = this.members()
    const { ids, everyone } = mentionedIds(m.text, mem, m.chips)
    this.owed = this.owed.filter((id) => id !== m.by)
    const tagged = ids.filter((id) => id !== m.by)
    if (everyone && m.by === 'owner') for (const x of mem) if (x.id !== m.by && !this.everyoneDone.has(x.id)) (this.everyoneDone.add(x.id), tagged.push(x.id))
    this.owed = [...new Set([...tagged, ...this.owed])]
    let want = this.owed
    if (!want.length) {
      const candidates: Candidate[] = mem.filter((x) => x.id !== m.by && !this.running.has(x.id))
      this.charge(LIMITS.routerUsd)
      if (this.tripped()) return
      want = await pickSpeakers(this.ctx, this.crew, { candidates, history: this.history() })
      if (this.ac.signal.aborted) return
    }
    const full = this.posted + this.running.size >= LIMITS.botMsgs
    const refused = want.filter((id) => !this.running.has(id) && (full || (this.perBot.get(id) ?? 0) >= LIMITS.perBot))
    this.queue = want.filter((id) => this.eligible(id) && !full)
    for (const id of [...this.queue, ...this.owed]) this.cause.set(id, m.by === 'owner' && this.cause.get(id) !== 'agent' ? 'user' : 'agent')
    this.owed = this.owed.filter((id) => !refused.includes(id))
    if (refused.length) this.trip(full ? 'messages' : 'per-bot')
  }

  private history(): { who: string; text: string }[] {
    const { ctx, crew } = this
    return ctx.tx.page(crew.id, undefined, 20, crew.threadSessionId).flatMap((e) => this.line(e) ?? [])
  }
  private line(e: Entry): { who: string; text: string } | undefined {
    const b = e.body
    if (b.kind === 'user_message') return { who: b.from ? b.from.name : 'Owner', text: b.text }
    if (b.kind === 'assistant_text' && !b.streaming) return { who: this.ctx.agents.get(e.authorAgentId ?? '')?.name ?? 'Bot', text: b.text }
    return undefined
  }

  private launch(): void {
    while (this.running.size < LIMITS.parallel && this.queue.length && this.posted + this.running.size < LIMITS.botMsgs && !this.ac.signal.aborted) {
      const id = this.queue.shift()!
      if (!this.eligible(id)) continue
      const forced = this.owed.includes(id)
      const cause = this.cause.get(id) ?? 'agent'
      this.cause.delete(id)
      this.owed = this.owed.filter((x) => x !== id)
      this.thinking.add(id)
      this.publish()
      const p = this.turn(id, forced, cause).then(
        (text) => {
          this.running.delete(id)
          this.thinking.delete(id)
          this.publish()
          // Posting happens here, as each Bot finishes, so messages appear in finish order and never interleave.
          if (text && !this.ac.signal.aborted) {
            const e = this.ctx.tx.add(this.crew.id, this.crew.threadSessionId, { kind: 'assistant_text', text, streaming: false }, id)
            this.posted++
            this.said.push({ id, name: this.ctx.agents.get(id)?.name ?? 'Bot', text })
            this.perBot.set(id, (this.perBot.get(id) ?? 0) + 1)
            this.passes = 0
            this.events.push(() => this.evaluate({ id: e.entryId, by: id, text }))
          } else if (!this.ac.signal.aborted) {
            if (++this.passes >= 2) { this.queue = []; this.owed = [] } // two passes in a row end the step
          }
          this.wake?.()
        },
      )
      this.running.set(id, p)
    }
  }

  /** One member's turn. Returns the text to post ('' = passed or nothing to say). */
  private async turn(botId: string, tagged: boolean, cause: 'user' | 'agent'): Promise<string> {
    const { ctx, crew } = this
    const member = ctx.agents.get(botId)
    if (!member) return ''
    ctx.agents.touch(botId)
    const t: Target = { agent: member, tAgentId: crew.id, tSessionId: crew.threadSessionId, mSessionId: `${crew.threadSessionId}:${botId}`, author: botId }
    const key = `crew-cursor:${t.mSessionId}`
    if (ctx.loop.providerSwitched(member, t.mSessionId)) { ctx.msgs.clear(t.mSessionId); kvSet(ctx.db, key, '0') } // provider changed: this member starts fresh
    const fresh = ctx.tx.after(crew.id, Number(kvGet(ctx.db, key) ?? 0)).filter((e) => e.sessionId === crew.threadSessionId)
    kvSet(ctx.db, key, String(fresh.at(-1)?.seq ?? Number(kvGet(ctx.db, key) ?? 0)))
    const lines = fresh.flatMap((e) => {
      if (e.authorAgentId === botId) return []
      const l = this.line(e)
      return l ? [`[${l.who}]: ${clip(l.text)}`] : []
    })
    const crewmates = this.members().filter((m) => m.id !== botId).map((m) => `${m.name}${m.role ? ` (${m.role})` : ''}`)
    const text = [
      `You are ${member.name}, in the crew thread "${crew.name}" with the owner and your crewmates: ${crewmates.join(', ') || 'nobody else'}.`,
      lines.length ? `New messages since your last turn:\n\n${lines.join('\n')}` : 'There are no new messages since your last turn.',
      `${tagged ? 'You were tagged, so answer. ' : ''}Reply only if you add something new; otherwise call pass. Tag a crewmate with @Name when they should answer. Keep it brief.`,
    ].join('\n\n')
    const flag = { passed: false }
    const parts: string[] = []
    // Authority: only a Bot answering the owner's own message acts as the owner's turn. A crewmate's tag or a Bot's message is a colleague's request.
    await ctx.loop.runTurn(t, { text, ...(this.taint.size ? { inheritSources: [...this.taint] } : {}) }, this.ac.signal, cause, {
      hold: (x) => parts.push(x),
      onUsage: (usd) => { this.charge(usd); this.tripped() },
      extraTools: [passTool(flag)],
      thread: crew.id,
      ...(this.hop ? { chain: this.hop } : {}),
    })
    for (const s of ctx.loop.takeSources(t.mSessionId)) this.taint.add(s) // what this Bot read taints the next speaker and the reply
    return flag.passed ? '' : parts.join('\n\n').trim()
  }
}
