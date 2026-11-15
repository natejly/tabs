import type { BotFrom, Crew, CrewFloor, Entry, FloorHow, FloorOverride, FloorPick, MentionChip } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { kvGet, kvSet } from '../../db.js'
import type { Target, ToolDef } from '../../tools/types.js'
import { completeExchange } from '../agents/exchange.js'
import { mentionedIds } from './mentions.js'
import { heldBack, hasOutbound, leadOf, rank, settle, type Member } from './manager.js'
import { CtxWeakMap } from '../../rawctx.js'
import { errMsg } from '../../util.js'

/** The brakes. Enforced here, never by the model. Tests shrink them.
 *  `botMsgs`/`perBot` are One voice's caps per owner message (the design doc's 3 / 2; the code had drifted to 16 / 6). Other styles scale them in `capsFor`.
 *  `hops`: how many @tag hand-overs a Bot-to-Bot chain may follow. */
export const LIMITS = { botMsgs: 3, perBot: 2, ms: 300_000, parallel: 2, everyoneParallel: 4, hops: 2 }
export const capsFor = (mode: FloorHow | 'one', rounds: number, members: number): { botMsgs: number; perBot: number } =>
  mode === 'discuss' ? { botMsgs: rounds * 2 + 2, perBot: rounds + 1 }
  : mode === 'round-robin' || mode === 'everyone' ? { botMsgs: members + 1, perBot: 2 }
  : { botMsgs: LIMITS.botMsgs, perBot: LIMITS.perBot }
export const PAUSED_NOTICE = 'Crew paused. Say continue to keep going.'
export const BUDGET_NOTICE = 'Crew paused (budget). Say continue.'

/** What Bot-started floors spent, per crew, over the last hour. In memory: a restart resets it (ponytail: persist in kv if restarts matter). */
const spend = new CtxWeakMap<{ at: number; crewId: string; usd: number }[]>()
const HOUR = 3_600_000
export function botSpent(ctx: Ctx, crewId?: string, now = Date.now()): number {
  const l = (spend.get(ctx) ?? []).filter((s) => now - s.at < HOUR)
  spend.set(ctx, l)
  return l.filter((s) => !crewId || s.crewId === crewId).reduce((n, s) => n + s.usd, 0)
}

/** What the floor knows about one message in the thread. */
export interface FloorMsg { id: string; by: 'owner' | string; text: string; chips?: MentionChip[]; /** The Bot whose message the owner replied to (it answers, no picker). */ replyBot?: string; /** The chip the owner armed for this message. */ floor?: FloorOverride; /** A Bot wrote into the crew (message_bot): if it asked for a reply, the thread's answer goes back when the floor ends. */ from?: BotFrom; /** Untrusted sources the sending Bot's turn had read: every turn in this floor starts tainted. */ taint?: string[] }

export const roleOf = (a: { role?: string; instructions: string }): string => (a.role || a.instructions.split('\n').find((l) => l.trim()) || '').trim().slice(0, 100)

const passTool = (flag: { passed: boolean; agrees: boolean }): ToolDef => ({
  name: 'pass',
  description: 'Say nothing this time: you have nothing new to add. `agrees`: true when you would only have agreed with a crewmate (the thread shows a small "agreed" reaction), false for any other reason.',
  properties: { agrees: { type: 'boolean', description: 'true if you would only have agreed' } },
  required: ['agrees'],
  endsTurn: true,
  summary: () => 'Pass',
  async run(input: Record<string, unknown>) { flag.passed = true; flag.agrees = input?.agrees === true; return 'Passed.' },
})

const clip = (s: string, n = 2000) => (s.length > n ? `${s.slice(0, n)}…` : s)

const COOL = 3
/** What one queued Bot is asked to do. */
interface Spec { pick: FloorPick; /** Hand-over depth: 0 answers the owner, 1 a tag from that Bot, ... */ hop: number; /** A Bot-to-Bot or second-voice reply: held back when it adds nothing. */ gate: boolean; solo?: boolean; wrap?: boolean; cause: 'user' | 'agent' }
type Turned = { text: string; passed: boolean; agrees: boolean }

/** One owner message's run of the thread: who speaks, in what order, until the style's turns are done or a brake trips. */
export class Floor {
  readonly ac = new AbortController()
  readonly done: Promise<void>
  private running = new Map<string, Promise<void>>()
  private queue: string[] = []
  private spec = new Map<string, Spec>()
  /** Forced speakers (tagged) who have not had the floor yet, in mention order. */
  private owed: string[] = []
  private events: (() => Promise<void>)[] = []
  private wake?: () => void
  private posted = 0
  private perBot = new Map<string, number>()
  private passes = 0
  private cost = 0
  /** Where the ledger's crew-floor / crew-novelty rows were when this floor began: what lies past it is this floor's picker spend. */
  private mark: number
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
  private how?: FloorHow
  private mode: 'one' | 'discuss' | 'round-robin' | 'everyone' = 'one'
  private rounds = 0
  private round = 0
  private wrapped = false
  /** Bots that may not tag crewmates (the owner chose "Just <Bot>"). */
  private solo = new Set<string>()
  private passedIds: string[] = []
  private hopOf = new Map<string, number>()
  /** Cached: state() also runs after the floor ends, when the store may be gone. */
  private lead?: string

  constructor(private ctx: Ctx, readonly crew: Crew, first: FloorMsg) {
    this.botStarted = first.by !== 'owner'
    this.lead = leadOf(crew, crew.memberIds.map((id) => ({ id })))
    this.mark = this.ledgerMark()
    this.done = this.run(first).finally(() => {
      this.thinking.clear()
      this.queue = []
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
    const live = !this.ac.signal.aborted
    const next = live ? [...this.running.keys(), ...this.queue].flatMap((id) => { const p = this.spec.get(id)?.pick; return p ? [p] : [] }) : []
    return {
      crewId: this.crew.id, running: this.running.size > 0 || (live && this.queue.length > 0), thinking: [...this.thinking],
      ...(this.brake ? { paused: this.brake } : {}),
      ...(this.lead ? { lead: this.lead } : {}),
      ...(this.how ? { how: this.how } : {}),
      ...(next.length ? { next } : {}),
      ...(this.passedIds.length ? { passed: [...this.passedIds] } : {}),
      ...(this.mode === 'discuss' && this.round ? { round: { n: this.round, of: this.rounds } } : {}),
    }
  }
  private publish(): void {
    this.ctx.hub.publish('crewfloor', this.state())
  }

  private members(): Member[] {
    const crew = this.ctx.store<Crew>('crews').get(this.crew.id) ?? this.crew
    return crew.memberIds.flatMap((id) => {
      const a = this.ctx.agents.get(id)
      return a && !a.archived ? [{ id, name: a.name, role: roleOf(a), takesPart: crew.participation?.[id] !== 'muted' }] : []
    })
  }
  private caps() { return capsFor(this.mode, this.rounds, this.members().length) }
  private eligible(id: string): boolean {
    return !this.running.has(id) && (this.perBot.get(id) ?? 0) < this.caps().perBot && this.members().some((m) => m.id === id)
  }
  private ledgerMark(): number {
    return (this.ctx.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM usage_calls').get() as { m: number }).m
  }
  /** What the picker and the novelty check really cost (read from the usage ledger), charged to this floor. */
  private meter(): void {
    if (this.ac.signal.aborted) return // a stopped floor may outlive its database (shutdown, tests)
    const r = this.ctx.db.prepare("SELECT COALESCE(SUM(usd), 0) AS u, COALESCE(MAX(rowid), ?) AS m FROM usage_calls WHERE rowid > ? AND agent_id = ? AND source IN ('crew-floor', 'crew-novelty')").get(this.mark, this.mark, this.crew.id) as { u: number; m: number }
    this.mark = r.m
    if (r.u > 0) this.charge(r.u)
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
        if (!this.running.size && !this.queue.length && !this.events.length) {
          if (await this.advance()) continue
          break
        }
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

  // ---- cooling: a Bot that was picked and passed sits out the next few owner messages unless tagged ----
  private coolKey = () => `crew-cool:${this.crew.id}`
  private cooling(): Record<string, number> {
    try { return JSON.parse(kvGet(this.ctx.db, this.coolKey()) ?? '{}') as Record<string, number> } catch { return {} }
  }
  private setCooling(c: Record<string, number>): void { kvSet(this.ctx.db, this.coolKey(), JSON.stringify(c)) }
  /** At an owner message: who is still sitting out, then one message of the cooling is used up. */
  private takeCooling(): Set<string> {
    const c = this.cooling()
    const out = new Set(Object.keys(c))
    this.setCooling(Object.fromEntries(Object.entries(c).flatMap(([k, n]) => (n > 1 ? [[k, n - 1]] : []))))
    return out
  }

  private pickOf = (id: string, reason: string, focus = '', confidence = 1): FloorPick => ({ id, focus, reason, confidence })
  private enqueue(ids: string[], o: Omit<Spec, 'pick'> & { picks?: Map<string, FloorPick>; reason: string }): void {
    for (const id of ids) {
      if (this.spec.has(id) && (this.running.has(id) || this.queue.includes(id))) continue
      this.spec.set(id, { hop: o.hop, gate: o.gate, solo: o.solo, wrap: o.wrap, cause: o.cause, pick: o.picks?.get(id) ?? this.pickOf(id, o.reason) })
      this.queue.push(id)
    }
  }
  private note(text: string): void { this.ctx.tx.add(this.crew.id, this.crew.threadSessionId, { kind: 'notice', text }) }

  /** Decide who may speak after message `m`. `reply`: a Bot of this floor just posted it, so only its own @tags continue (no picker re-run). A pick the caps refuse trips the brake. */
  private async evaluate(m: FloorMsg, reply = false): Promise<void> {
    const mem = this.members()
    this.lead = leadOf(this.crew, mem)
    const fromOwner = m.by === 'owner'
    const solo = this.solo.has(m.by)
    const { ids, everyone } = solo ? { ids: [] as string[], everyone: false } : mentionedIds(m.text, mem, m.chips)
    this.owed = this.owed.filter((id) => id !== m.by)
    let tagged = ids.filter((id) => id !== m.by)
    const hop = fromOwner ? 0 : (this.hopOf.get(m.by) ?? 0) + 1
    const cause: 'user' | 'agent' = fromOwner ? 'user' : 'agent'
    let how: FloorHow = 'tagged'
    const ov = fromOwner ? m.floor : undefined
    if (fromOwner && ov?.mode === 'just' && mem.some((x) => x.id === ov.botId)) { tagged = [ov.botId]; this.solo.add(ov.botId); how = 'solo' }
    else if (fromOwner && m.replyBot && !tagged.length && !everyone && mem.some((x) => x.id === m.replyBot)) { tagged = [m.replyBot]; how = 'reply' }
    const wantAll = fromOwner && !tagged.length && (everyone || ov?.mode === 'everyone')
    if (hop > LIMITS.hops && tagged.length && !fromOwner) tagged = [] // a tag chain is only followed so far
    const cooled = fromOwner && !reply && !this.how ? this.takeCooling() : new Set<string>()
    if (fromOwner && !reply && !this.how && ov?.mode === 'discuss') { this.mode = 'discuss'; this.round = 1; this.rounds = Math.max(1, Math.min(4, ov.rounds | 0)) }
    else if (fromOwner && !reply && !this.how && !tagged.length && !wantAll && (this.ctx.store<Crew>('crews').get(this.crew.id) ?? this.crew).style !== 'one-voice') {
      const c = this.ctx.store<Crew>('crews').get(this.crew.id) ?? this.crew
      if (c.style === 'discuss') { this.mode = 'discuss'; this.round = 1; this.rounds = c.discussRounds || 2 } else this.mode = 'round-robin'
    }
    if (tagged.length) {
      this.how ??= how
      this.owed = [...new Set([...tagged, ...this.owed])]
      this.enqueue(tagged, { hop, gate: hop > 0, cause, solo: how === 'solo', reason: how === 'solo' ? 'You chose it alone' : how === 'reply' ? 'You replied to it' : fromOwner ? 'You tagged it' : 'A crewmate tagged it' })
    } else if (wantAll) {
      this.mode = 'everyone'
      this.how = 'everyone'
      const all = mem.filter((x) => x.takesPart && x.id !== m.by)
      this.enqueue(all.map((x) => x.id), { hop: 0, gate: false, cause, reason: 'You asked everyone' })
    } else if (!reply && this.mode === 'round-robin') {
      this.how = 'round-robin'
      this.enqueue(mem.filter((x) => x.takesPart && x.id !== m.by).map((x) => x.id), { hop: 0, gate: false, cause, reason: 'Round-robin' })
    } else if (!reply) await this.choose(m, mem, cooled, fromOwner)
    if (this.ac.signal.aborted) return
    const caps = this.caps()
    const want = [...this.queue, ...this.owed]
    const full = this.posted + this.running.size >= caps.botMsgs
    const refused = want.filter((id) => !this.running.has(id) && (full || (this.perBot.get(id) ?? 0) >= caps.perBot))
    if (refused.length) {
      this.queue = this.queue.filter((id) => !refused.includes(id))
      this.owed = this.owed.filter((id) => !refused.includes(id))
      this.trip(full ? 'messages' : 'per-bot')
    }
    for (const id of this.queue) this.hopOf.set(id, this.spec.get(id)?.hop ?? 0)
    this.publish()
  }

  /** No tag and no reply: the picker (or a rule that replaces it) chooses. */
  private async choose(m: FloorMsg, mem: Member[], cooled: Set<string>, fromOwner: boolean): Promise<void> {
    const tainted = this.taint.size > 0
    const cand = mem.filter((x) => x.takesPart && x.id !== m.by && !this.running.has(x.id) && !cooled.has(x.id) && !(tainted && hasOutbound(this.ctx, this.ctx.agents.get(x.id)!)))
    const lead = () => {
      const l = leadOf(this.crew, mem.filter((x) => x.takesPart)) // a muted lead hands the answer to the next Bot taking part
      return l && l !== m.by ? l : undefined
    }
    const asLead = (reason: string) => {
      const id = lead()
      if (id) { this.how = 'lead'; this.enqueue([id], { hop: 0, gate: false, cause: 'user', reason, picks: new Map([[id, this.pickOf(id, reason, 'a general answer', 0)]]) }) }
      else this.note('Nobody in this crew is taking part. Tag a Bot, or turn someone on in Crew settings.')
    }
    if (!cand.length) { if (fromOwner) asLead('The lead answers when nobody else can'); return }
    if (cand.length === 1 && fromOwner && mem.filter((x) => x.takesPart).length === 1) { this.how = 'only'; this.enqueue([cand[0]!.id], { hop: 0, gate: false, cause: 'user', reason: 'The only Bot taking part' }); return }
    const lastSpoke = this.lastSpoke()
    const r = await rank(this.ctx, this.crew, { candidates: cand, history: this.history(), lead: lead(), lastSpoke, signal: this.ac.signal })
    this.meter()
    if (this.ac.signal.aborted || this.tripped()) return
    const plan = settle(r, { ownerSpoke: fromOwner })
    if (plan.plan === 'speak') {
      this.how ??= this.mode === 'discuss' ? 'discuss' : 'manager'
      const picks = new Map(plan.picks.map((p) => [p.id, p]))
      plan.picks.forEach((p, i) => {
        this.event('handoff', p.id, p.focus)
        this.enqueue([p.id], { hop: 0, gate: i > 0 || (this.mode === 'discuss' && this.round > 1), cause: fromOwner ? 'user' : 'agent', picks, reason: p.reason })
      })
    } else if (plan.plan === 'clarify') {
      this.how = 'clarify'
      this.clarify(m, plan.options)
    } else if (plan.plan === 'lead') asLead('The picker was not sure, so the lead answers')
  }

  /** The lead asks once, as a card whose buttons act like @mentions (crew.clarify widget). */
  private clarify(m: FloorMsg, options: FloorPick[]): void {
    const mem = this.members()
    const lead = leadOf(this.crew, mem)
    const by = new Map(mem.map((x) => [x.id, x]))
    const named = options.flatMap((o) => { const x = by.get(o.id); return x ? [{ id: x.id, label: x.name, sub: o.focus || x.role }] : [] })
    const data = {
      title: 'Who should take this?',
      body: `That could be ${named.map((n) => n.label).join(', ').replace(/, ([^,]*)$/, ' or $1')}. I am not sure which you mean.`,
      options: [...named, { id: 'everyone', label: 'Everyone', sub: '' }, { id: 'never', label: 'Never mind', sub: '' }],
    }
    this.ctx.tx.add(this.crew.id, this.crew.threadSessionId, { kind: 'widget', pluginId: 'crew', type: 'crew.clarify', data: data, fallback: `${data.title} ${data.body} Reply with a Bot's name, "everyone" or "never mind".`, state: 'active' }, lead)
    void m
  }

  /** The floor's own turns are done: the next Discuss round, or the lead's wrap-up. true = more work queued. */
  private async advance(): Promise<boolean> {
    if (this.ac.signal.aborted || this.tripped()) return false
    if (this.mode === 'discuss' && this.round < this.rounds && this.said.length) {
      const mem = this.members()
      const cand = mem.filter((x) => x.takesPart && !(this.taint.size > 0 && hasOutbound(this.ctx, this.ctx.agents.get(x.id)!)))
      const r = cand.length > 1 ? await rank(this.ctx, this.crew, { candidates: cand, history: this.history(), lead: leadOf(this.crew, mem), lastSpoke: this.lastSpoke(), signal: this.ac.signal }) : null
      this.meter()
      if (this.ac.signal.aborted || this.tripped()) return false
      const plan = settle(r, { ownerSpoke: false })
      if (plan.plan === 'speak') {
        this.round++
        const picks = new Map(plan.picks.map((p) => [p.id, p]))
        plan.picks.forEach((p) => this.event('handoff', p.id, p.focus))
        this.enqueue(plan.picks.map((p) => p.id), { hop: 0, gate: true, cause: 'agent', picks, reason: 'a new point' })
        this.publish()
        return this.queue.length > 0
      }
    }
    return this.wrapUp()
  }
  /** The lead sums up what the crew landed on, once, when more than one Bot spoke in a multi-voice style. */
  private wrapUp(): boolean {
    if (this.wrapped || this.mode === 'one' || new Set(this.said.map((s) => s.id)).size < 2) return false
    const lead = leadOf(this.crew, this.members())
    if (!lead || (this.perBot.get(lead) ?? 0) >= this.caps().perBot) return false
    this.wrapped = true
    this.enqueue([lead], { hop: 0, gate: false, wrap: true, cause: 'agent', reason: 'Sums up', picks: new Map([[lead, this.pickOf(lead, 'The lead sums up', 'where they landed', 1)]]) })
    return true
  }

  private lastSpoke(): Map<string, number> {
    const out = new Map<string, number>()
    const page = this.ctx.tx.page(this.crew.id, undefined, 20, this.crew.threadSessionId)
    page.forEach((e, i) => { if (e.body.kind === 'assistant_text' && e.authorAgentId && !out.has(e.authorAgentId)) out.set(e.authorAgentId, i) })
    return out
  }
  private history(): { who: string; text: string }[] {
    const { ctx, crew } = this
    return ctx.tx.page(crew.id, undefined, 20, crew.threadSessionId).flatMap((e) => this.line(e) ?? [])
  }
  private line(e: Entry): { who: string; text: string } | undefined {
    const b = e.body
    if (b.kind === 'user_message') return { who: b.from ? b.from.name : b.initiator === 'user' ? 'Owner' : b.initiator === 'agent' ? 'Bot' : b.initiator[0]!.toUpperCase() + b.initiator.slice(1), text: b.text } // only a real owner message is the Owner
    if (b.kind === 'assistant_text' && !b.streaming) return { who: this.ctx.agents.get(e.authorAgentId ?? '')?.name ?? 'Bot', text: b.text }
    return undefined
  }

  private event(type: 'passed' | 'agreed' | 'handoff', id: string, text?: string): void {
    const name = this.ctx.agents.get(id)?.name ?? 'Bot'
    this.ctx.tx.add(this.crew.id, this.crew.threadSessionId, { kind: 'crew_event', type, botId: id, text: type === 'handoff' ? text ?? '' : type === 'agreed' ? `${name} agreed` : `${name} passed` }, id)
  }

  private launch(): void {
    const width = this.mode === 'everyone' ? LIMITS.everyoneParallel : this.mode === 'round-robin' ? 1 : LIMITS.parallel
    while (this.running.size < width && this.queue.length && this.posted + this.running.size < this.caps().botMsgs && !this.ac.signal.aborted) {
      const id = this.queue.shift()!
      if (!this.eligible(id)) continue
      const forced = this.owed.includes(id)
      const sp = this.spec.get(id)!
      this.owed = this.owed.filter((x) => x !== id)
      this.thinking.add(id)
      this.publish()
      const p = (async () => {
        let out: Turned = { text: '', passed: false, agrees: false }
        try { out = await this.turn(id, forced, sp) } catch (e) { this.ctx.audit.log('crew_turn_failed', id, { crewId: this.crew.id, error: errMsg(e) }) }
        // The novelty check runs while the Bot still holds its slot, so the floor cannot look finished before the reply is posted or held.
        let held: { hold: boolean; agreement: boolean } | undefined
        if (out.text && !out.passed && sp.gate && !this.ac.signal.aborted) {
          const r = await heldBack(this.ctx, this.crew, { who: this.ctx.agents.get(id)?.name ?? 'Bot', text: out.text, history: this.history(), signal: this.ac.signal })
          this.meter()
          if (r.hold) held = r
        }
        this.running.delete(id)
        this.thinking.delete(id)
        this.spec.delete(id)
        if (!this.members().some((m) => m.id === id)) {
          this.publish()
          this.wake?.()
          return
        }
        if (!this.ac.signal.aborted) {
          if (out.text && !out.passed && !held) {
            const e = this.ctx.tx.add(this.crew.id, this.crew.threadSessionId, { kind: 'assistant_text', text: out.text, streaming: false, ...(sp.pick.focus ? { focus: sp.pick.focus } : {}) }, id)
            this.posted++
            this.said.push({ id, name: this.ctx.agents.get(id)?.name ?? 'Bot', text: out.text })
            this.perBot.set(id, (this.perBot.get(id) ?? 0) + 1)
            this.passes = 0
            if (!sp.wrap) this.events.push(() => this.evaluate({ id: e.entryId, by: id, text: out.text }, true))
          } else if (!sp.wrap) {
            // A pass, or a draft that only agreed: a quiet row or a reaction, never a full reply.
            const agreed = held ? held.agreement : out.agrees
            this.event(agreed ? 'agreed' : 'passed', id)
            if (!agreed && !forced && !held) { this.passedIds.push(id); this.setCooling({ ...this.cooling(), [id]: COOL }) }
            if (++this.passes >= 2 && this.mode !== 'everyone' && this.mode !== 'round-robin') { this.queue = []; this.owed = [] } // two passes in a row end the step
          }
        }
        this.publish()
        this.wake?.()
      })()
      this.running.set(id, p)
    }
  }

  /** One member's turn. */
  private async turn(botId: string, tagged: boolean, sp: Spec): Promise<Turned> {
    const { ctx, crew } = this
    const member = ctx.agents.get(botId)
    if (!member) return { text: '', passed: false, agrees: false }
    ctx.agents.touch(botId)
    const t: Target = { agent: member, tAgentId: crew.id, tSessionId: crew.threadSessionId, mSessionId: `${crew.threadSessionId}:${botId}`, author: botId }
    const key = `crew-cursor:${t.mSessionId}`
    const fresh = ctx.tx.after(crew.id, Number(kvGet(ctx.db, key) ?? 0)).filter((e) => e.sessionId === crew.threadSessionId)
    kvSet(ctx.db, key, String(fresh.at(-1)?.seq ?? Number(kvGet(ctx.db, key) ?? 0)))
    const lines = fresh.flatMap((e) => {
      if (e.authorAgentId === botId) return []
      const l = this.line(e)
      return l ? [`[${l.who}]: ${clip(l.text)}`] : []
    })
    // A routine/trigger/task payload this Bot has not yet seen is outside content: the turn that reads it starts tainted, even on the owner's next message.
    for (const e of fresh) if (e.body.kind === 'user_message' && e.body.initiator !== 'user' && !e.body.from) this.taint.add(e.body.initiator)
    const crewmates = this.members().filter((m) => m.id !== botId).map((m) => `${m.name}${m.role ? ` (${m.role})` : ''}`)
    const ask = sp.wrap
      ? 'The crew has finished talking. Sum up in two to four sentences where they landed: what is agreed, what is still open, and the decision the owner has to make, if any. Do not repeat each message. Call pass only if there is nothing to sum up.'
      : [
        tagged ? 'You were tagged, so answer. ' : '',
        sp.pick.focus ? `The floor manager asked you to cover: "${sp.pick.focus}". Answer that; call pass only if a crewmate already did. ` : '',
        sp.gate ? 'Reply only with something new: new information, a correction with evidence, a question, or a tool result. If you would only agree, call pass with agrees true. ' : 'Reply only if you add something new; otherwise call pass. ',
        sp.solo ? 'Answer on your own; do not tag crewmates. ' : 'Tag a crewmate with @Name when they should answer. ',
        'Keep it brief.',
      ].join('')
    const text = [
      `You are ${member.name}, in the crew thread "${crew.name}" with the owner and your crewmates: ${crewmates.join(', ') || 'nobody else'}.`,
      lines.length ? `New messages since your last turn:\n\n${lines.join('\n')}` : 'There are no new messages since your last turn.',
      ask,
    ].join('\n\n')
    const flag = { passed: false, agrees: false }
    const parts: string[] = []
    // Authority: only a Bot answering the owner's own message acts as the owner's turn. A crewmate's tag or a Bot's message is a colleague's request.
    await ctx.loop.runTurn(t, { text, ...(this.taint.size ? { inheritSources: [...this.taint] } : {}) }, this.ac.signal, sp.cause, {
      hold: (x) => parts.push(x),
      onUsage: (usd) => { this.charge(usd); this.tripped() },
      extraTools: [passTool(flag)],
      thread: crew.id,
      ...(this.hop ? { chain: this.hop } : {}),
    })
    for (const s of ctx.loop.takeSources(t.mSessionId)) this.taint.add(s) // what this Bot read taints the next speaker and the reply
    return { text: flag.passed ? '' : parts.join('\n\n').trim(), passed: flag.passed, agrees: flag.agrees }
  }
}
