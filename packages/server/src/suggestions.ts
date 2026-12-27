import { chatStepPatch, MAX_OPEN_SUGGESTIONS } from '@boathouse/protocol'
import type { Agent, Suggestion, SuggestionKind, SuggestionPayload, SuggestionStatus } from '@boathouse/protocol'
import type { Ctx } from './ctx.js'
import { Coll, kvGet, kvSet } from './db.js'
import { proactiveExtras, type ProactiveSource } from './heartbeat.js'
import { checkProposal } from './skills.js'
import { redactValue } from './redact.js'
import type { Target, TurnState } from './tools/types.js'
import { errMsg, HttpError, uid } from './util.js'

const MAX_NOTICES = 10
const lc = (s: string) => s.trim().toLowerCase()

/** What makes two cards the same. For a set time that is the whole prompt: a follow-up's name is cut short. */
export const keyOf = (p: SuggestionPayload): string =>
  p.kind === 'integration' ? p.pluginId : p.kind === 'routine' ? (p.at === undefined ? `${lc(p.name)}|${p.cron.trim()}` : `${p.prompt}|${p.at}`) : p.kind === 'profile' ? lc(p.text) : lc(p.name)

const whenOf = (ctx: Ctx, p: { cron: string; at?: number }): string =>
  p.at === undefined ? p.cron : `once, ${new Date(p.at).toLocaleString('en-US', { timeZone: ctx.settings.timezone(), weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`

const titleOf = (ctx: Ctx, p: SuggestionPayload): string =>
  p.kind === 'integration' ? `Add ${ctx.plugins.get(p.pluginId)?.name ?? p.pluginId}`
  : p.kind === 'agent' ? `New Bot: ${p.name}`
  : p.kind === 'group_chat' || p.kind === 'crew' ? `New crew: ${p.name}`
  : p.kind === 'skill' ? `New skill: ${p.name}`
  : p.kind === 'profile' ? 'Add to About you'
  : `New routine: ${p.name} (${whenOf(ctx, p)})`

/** S: agent -> owner proposal cards. Accepting performs the creation as an owner action. */
export class Suggestions {
  private coll: Coll<Suggestion>
  private busy = new Set<string>()
  constructor(private ctx: Ctx) {
    this.coll = new Coll<Suggestion>(ctx.db, 'suggestions')
  }

  list(agentId?: string, status?: SuggestionStatus): Suggestion[] {
    return this.coll.list(agentId).filter((s) => !status || s.status === status)
  }
  get = (id: string): Suggestion | undefined => this.coll.get(id)

  // ---- notices back to the Bot ("Owner accepted: ...") ----
  addNotice(botId: string, text: string): void {
    const key = `notices:${botId}`
    const cur = JSON.parse(kvGet(this.ctx.db, key) ?? '[]') as string[]
    kvSet(this.ctx.db, key, JSON.stringify([...cur, text].slice(-MAX_NOTICES)))
  }
  pendingNotices = (botId: string): string[] => JSON.parse(kvGet(this.ctx.db, `notices:${botId}`) ?? '[]') as string[]
  /** Delivered with the Bot's next turn. */
  takeNotices(botId: string): string[] {
    const n = this.pendingNotices(botId)
    if (n.length) kvSet(this.ctx.db, `notices:${botId}`, '[]')
    return n
  }

  // ---- create (the `suggest` / `skill_propose` tools) ----

  /** Throws an actionable Error (shown to the Bot) when the suggestion is invalid, a duplicate, or over the limit. */
  create(t: Target, turn: TurnState, payload: SuggestionPayload, reason: string): Suggestion {
    const { ctx } = this
    const bot = t.agent
    this.validate(bot.id, payload)
    const key = keyOf(payload)
    const dup = this.list(bot.id).find((s) => s.kind === payload.kind && s.key === key)
    if (dup) throw new Error(`suggest ignored because you already suggested this (${dup.status}). Don't repeat it; carry on with the task.`)
    // Agent cards that an open crew refers to travel with it and do not count against the limit.
    const refs = new Set(
      [...this.list(bot.id, 'open').map((s) => s.payload), payload].flatMap((p) => (p.kind === 'group_chat' || p.kind === 'crew' ? p.memberIds.filter((m) => m.startsWith('new:')).map((m) => lc(m.slice(4))) : [])),
    )
    // A card for one set time stands for something the Bot said it would do, so other cards never use up its place, nor it theirs. One whose time has passed counts for nothing.
    const timed = (p: SuggestionPayload): number | undefined => (p.kind === 'routine' ? p.at : undefined)
    const open = this.list(bot.id, 'open').filter((s) => !(s.payload.kind === 'agent' && refs.has(lc(s.payload.name))) && (timed(payload) === undefined ? timed(s.payload) === undefined : (timed(s.payload) ?? 0) > Date.now()))
    if (open.length >= MAX_OPEN_SUGGESTIONS) throw new Error(`suggest failed because you already have ${MAX_OPEN_SUGGESTIONS} open suggestions. Wait for the owner to respond; don't retry.`)

    const id = uid()
    const title = titleOf(ctx, payload)
    const extras =
      turn.source === 'user'
        ? {}
        : proactiveExtras(ctx, bot, turn.source as ProactiveSource, turn.why ?? (turn.source === 'routine' ? 'A routine ran' : 'A background task finished'))
    const entry = ctx.tx.add(
      t.tAgentId, t.tSessionId,
      { kind: 'suggestion', suggestionId: id, suggestionKind: payload.kind, payload, title, reason: reason.slice(0, 500), status: 'open', ...extras },
      t.author,
    )
    const s: Suggestion = {
      id, agentId: bot.id, transcriptAgentId: t.tAgentId, entryId: entry.entryId, kind: payload.kind, key, payload, title,
      reason: reason.slice(0, 500), status: 'open', createdAt: Date.now(),
    }
    this.coll.put(s)
    // Accepting creates Bots/routines/integrations, so only Dismiss is inline; accept opens the card.
    ctx.inbox.publish({ id: `suggestion:${id}`, pluginId: 'core', agentId: bot.id, kind: 'question', title, summary: s.reason, actionable: true, href: `chat/${t.tAgentId}?entry=${entry.entryId}`, actions: [{ id: 'dismiss', label: 'Dismiss' }] })
    ctx.audit.log('suggestion_created', bot.id, { suggestionId: id, kind: payload.kind, key, held: 'held' in extras })
    return s
  }

  private validate(botId: string, p: SuggestionPayload): void {
    const { ctx } = this
    if (p.kind === 'integration') {
      const m = ctx.plugins.get(p.pluginId)
      if (!m || m.id === 'core' || m.suggestable === false) throw new Error(`suggest failed because "${p.pluginId}" is not in the plugin catalog. Use an id from the not-connected list.`)
      const bot = ctx.agents.get(botId)
      if (bot && ctx.plugins.idsFor(bot).includes(m.id)) throw new Error(`suggest failed because ${m.name} is already enabled for you.`)
    } else if (p.kind === 'agent') {
      if (!p.name.trim() || p.name.length > 100) throw new Error('suggest failed because "name" must be 1-100 characters.')
      if (!p.instructions.trim() || p.instructions.length > 20_000) throw new Error('suggest failed because "instructions" must be 1-20000 characters.')
      for (const id of p.plugins ?? []) if (!ctx.plugins.get(id)) throw new Error(`suggest failed because plugin "${id}" does not exist.`)
    } else if (p.kind === 'group_chat' || p.kind === 'crew') {
      if (!p.name.trim() || p.name.length > 100) throw new Error('suggest failed because "name" must be 1-100 characters.')
      if (p.memberIds.length < 2 || p.memberIds.length > 50) throw new Error('suggest failed because a crew needs 2-50 members.')
      for (const m of p.memberIds) {
        if (m.startsWith('new:')) {
          const hasCard = this.list(botId).some((s) => s.kind === 'agent' && s.status !== 'dismissed' && lc((s.payload as { name: string }).name) === lc(m.slice(4)))
          if (!hasCard) throw new Error(`suggest failed because "${m}" has no agent suggestion with that name. Suggest the agent first (same turn), then the crew.`)
        } else if (ctx.agents.get(m)?.kind !== 'bot' || ctx.agents.get(m)?.isMain) throw new Error(`suggest failed because "${m}" is not a Bot id a crew can have (the main Bot never joins one). Use an existing Bot id or "new:<name>".`)
      }
    } else if (p.kind === 'skill') {
      try {
        checkProposal(p.name, p.description, p.body)
      } catch (e) {
        throw new Error(`suggest failed because ${errMsg(e)}.`)
      }
    } else if (p.kind === 'profile') {
      if (!p.text.trim() || p.text.length > 300 || p.text.includes('\n')) throw new Error('profile_suggest failed because "text" must be one line of 1-300 characters.')
    } else {
      if (!p.name.trim() || !p.prompt.trim()) throw new Error('suggest failed because a routine needs a name and a prompt.')
      if (p.at !== undefined) {
        if (!(p.at > Date.now())) throw new Error('suggest failed because the time must be in the future.')
        return
      }
      try {
        ctx.scheduler.validate(p.cron, ctx.settings.timezone())
      } catch (e) {
        throw new Error(`suggest failed because the cron is invalid (${errMsg(e)}).`)
      }
    }
  }

  // ---- owner actions ----

  dismiss(id: string): Suggestion {
    const s = this.open(id)
    return this.settle(s, 'dismissed')
  }

  async accept(id: string): Promise<Suggestion> {
    const s = this.open(id)
    if (this.busy.has(id)) throw new HttpError(409, 'Already being accepted')
    this.busy.add(id)
    try {
      const bot = this.ctx.agents.get(s.agentId)
      if (!bot) throw new HttpError(404, 'The Bot that made this suggestion no longer exists')
      const r = await this.perform(s, bot.id)
      const done = this.settle(s, 'accepted', r.result, r.note)
      r.after?.() // after settle, so its final note is never overwritten by the interim one
      this.addNotice(bot.id, `Owner accepted: ${s.title}${r.note ? ` (${r.note})` : ''}${r.detail ? `. ${r.detail}` : ''}`)
      this.ctx.audit.log('suggestion_accepted', bot.id, { suggestionId: id, kind: s.kind, result: r.result })
      return done
    } finally {
      this.busy.delete(id)
    }
  }

  private open(id: string): Suggestion {
    const s = this.get(id)
    if (!s) throw new HttpError(404, 'No such suggestion')
    if (s.status !== 'open') throw new HttpError(409, `Suggestion is already ${s.status}`)
    return s
  }

  private settle(s: Suggestion, status: 'accepted' | 'dismissed', result?: Record<string, unknown>, note?: string): Suggestion {
    const next: Suggestion = { ...s, status, resolvedAt: Date.now(), ...(result ? { result } : {}) }
    this.coll.put(next)
    this.ctx.inbox.retract(`suggestion:${s.id}`)
    this.ctx.tx.update(s.entryId, { status, ...(note ? { note } : {}) })
    return next
  }

  private async perform(s: Suggestion, botId: string): Promise<{ result: Record<string, unknown>; note?: string; detail?: string; after?: () => void }> {
    const { ctx } = this
    const p = s.payload
    const bot = ctx.agents.get(botId)!
    switch (p.kind) {
      case 'integration': {
        const m = ctx.plugins.get(p.pluginId)
        if (!m) throw new HttpError(400, `Plugin "${p.pluginId}" no longer exists`)
        ctx.agents.update(bot.id, { plugins: [...new Set([...ctx.plugins.idsFor(bot), m.id])] })
        const st = ctx.plugins.status(m)
        if (st.state === 'ready') return { result: { pluginId: m.id, state: 'enabled' }, detail: `${m.name} is now enabled for you.` }
        // Not connectable yet (or the connection lapsed): it is switched on, its tools appear once the owner connects it.
        return { result: { pluginId: m.id, state: st.state, connect: `boathouse://connect/${m.id}` }, note: 'needs connection', detail: `${m.name} is enabled, but its tools are unavailable until the owner connects it. ${ctx.plugins.connectNote(m, st.state === 'needs_connection' ? st.hint : undefined)}` }
      }
      case 'agent': {
        // The new Bot runs on this Bot's words. One the owner keeps to itself (made from a file, or paused) passes its limits on with them, so a yes here is not a way around them.
        const held = !!bot.pauseBotMessages, own = ctx.plugins.idsFor(bot)
        const plugins = p.plugins ? [...new Set([...p.plugins, ...ctx.plugins.everyBotIds()])] : held ? ctx.plugins.defaultIds() : undefined // a Bot picks tools for a new Bot, never takes the owner's connections from it
        const input = { name: p.name, instructions: p.instructions, ...(p.color ? { color: p.color } : {}), ...(plugins ? { plugins: held ? plugins.filter((id) => own.includes(id)) : plugins } : {}) }
        let a = ctx.agents.create(input)
        if (held) {
          a = ctx.agents.update(a.id, { ...chatStepPatch('ask'), lasting: true, pauseBotMessages: true })
          ctx.agents.switchedOff(a.id, bot.pluginsOff ?? [])
        }
        ctx.plugins.agentCreated(a, input)
        return { result: { agentId: a.id }, ...(held ? { note: 'starts in Ask first' } : {}), detail: `Created Bot "${a.name}" (id ${a.id}).` }
      }
      case 'group_chat':
      case 'crew': {
        const ids: string[] = []
        for (const m of p.memberIds) ids.push(m.startsWith('new:') ? await this.newMember(s.agentId, m.slice(4)) : m)
        return this.byPlugin(s, bot, ids)
      }
      case 'skill': {
        const sk = ctx.skills.installText(p.name, p.description, p.body, true)
        ctx.agents.update(bot.id, { skills: [...new Set([...(bot.skills ?? []), sk.name])] })
        return { result: { skill: sk.name }, detail: `Skill "${sk.name}" is installed and enabled for you.` }
      }
      case 'profile': // retired kind: the owning plugin files it
        return this.byPlugin(s, bot, [])
      case 'routine': {
        if (p.at !== undefined && p.at <= Date.now()) throw new HttpError(409, 'That time has passed, so nothing was scheduled. Dismiss this, or ask the Bot for a new time.')
        const dup = this.sameRoutine(bot.id, p)
        if (dup) throw new HttpError(409, `You already have a routine "${dup.name}" with the same ${dup.prompt.trim() === p.prompt.trim() ? 'task' : 'schedule'}. Dismiss this suggestion instead.`)
        return { result: { pending: 'approval' }, note: 'waiting for approval', after: () => void this.createRoutine(s, p), detail: 'The routine goes through the normal approval; you will get another notice when it is created.' }
      }
    }
  }

  /** A kind a plugin owns (crew, profile): the first plugin whose `performSuggestion` claims it carries it out. Enablement is not consulted (the direct calls never did); its errors are the accept's. */
  private byPlugin(s: Suggestion, bot: Agent, memberIds: string[]): { result: Record<string, unknown>; detail: string } {
    for (const m of this.ctx.plugins.list()) {
      const r = m.performSuggestion?.(this.ctx, { payload: s.payload, bot, memberIds })
      if (r) return r
    }
    throw new HttpError(400, `Nothing can carry out a "${s.payload.kind}" suggestion`)
  }

  /** `new:<name>`: the Bot of an agent suggestion made by the same Bot; creating it now if the owner has not accepted it yet. */
  private async newMember(botId: string, name: string): Promise<string> {
    const card = this.list(botId).find((s) => s.kind === 'agent' && s.status !== 'dismissed' && lc((s.payload as { name: string }).name) === lc(name))
    if (!card) throw new HttpError(400, `Unknown member "new:${name}": no agent suggestion with that name`)
    if (card.status === 'open') return (await this.accept(card.id)).result?.agentId as string
    return card.result?.agentId as string
  }

  /** A live routine of this Bot with the same prompt or the same cron: accepting would add a duplicate. For a set time, only the same prompt at that time: two follow-ups for "tomorrow" share a minute, and "I'll check back in an hour" can be said twice. */
  private sameRoutine(botId: string, p: Extract<SuggestionPayload, { kind: 'routine' }>) {
    return this.ctx.scheduler.list(botId).find((r) => r.state !== 'done' && !r.internal && ((r.prompt.trim() === p.prompt.trim() && (p.at === undefined || r.trigger.kind !== 'once' || Math.abs(r.trigger.at - p.at) < 60_000)) || (p.at === undefined && r.trigger.kind === 'cron' && r.cron === p.cron.trim())))
  }

  /** The card's footer follows the real outcome of the approval, never the interim "waiting" note. */
  private finish(s: Suggestion, note: string, result?: Record<string, unknown>): void {
    this.ctx.tx.update(s.entryId, { note })
    if (result) { const cur = this.get(s.id); if (cur) this.coll.put({ ...cur, result }) }
  }

  /** Routine creation still goes through the automation_write approval gate; this is the same path routine_create takes. */
  private async createRoutine(s: Suggestion, p: Extract<SuggestionPayload, { kind: 'routine' }>): Promise<void> {
    const { ctx } = this
    const bot = ctx.agents.get(s.agentId)
    const host = ctx.agents.get(s.transcriptAgentId) ?? bot
    if (!bot || !host) return
    const input = { name: p.name, prompt: p.prompt, ...(p.at !== undefined ? { trigger: { kind: 'once' as const, at: p.at } } : { cron: p.cron }) }
    const toolUseId = `suggestion-${s.id}`
    const card = ctx.tx.add(host.id, host.currentSessionId, { kind: 'tool_call', toolUseId, name: 'routine_create', surface: 'automation_write', input: redactValue(input), status: 'running', startedAt: Date.now() }, host.id === bot.id ? undefined : bot.id)
    try {
      const g = await ctx.approvals.gate({
        t: { agent: bot, tAgentId: host.id, tSessionId: host.currentSessionId, mSessionId: '', ...(host.id === bot.id ? {} : { author: bot.id }) },
        surface: 'automation_write', toolName: 'routine_create', toolUseId, toolEntryId: card.entryId, input,
        summary: `Create routine "${p.name}" (${whenOf(ctx, p)})`, detail: `${p.name}\n${p.at === undefined ? 'cron: ' : ''}${whenOf(ctx, p)}\n\n${p.prompt}`, signal: new AbortController().signal, source: 'user',
      })
      if (!g.ok) {
        ctx.tx.update(card.entryId, { status: 'denied', output: g.reason, endedAt: Date.now() })
        this.addNotice(bot.id, `The routine "${p.name}" was not created: ${g.reason}`)
        this.finish(s, 'not created', { denied: g.reason })
        return
      }
      const r = ctx.scheduler.create(host.id, input)
      ctx.tx.update(card.entryId, { status: 'done', output: `Created routine ${r.id}`, endedAt: Date.now() })
      this.addNotice(bot.id, `Routine "${p.name}" was created (id ${r.id}).`)
      this.finish(s, 'routine created', { routineId: r.id })
    } catch (e) {
      ctx.tx.update(card.entryId, { status: 'error', output: errMsg(e), endedAt: Date.now() })
      this.addNotice(bot.id, `The routine "${p.name}" was not created: ${errMsg(e)}`)
      this.finish(s, 'not created', { error: errMsg(e) })
    }
  }
}

export type { SuggestionKind }
