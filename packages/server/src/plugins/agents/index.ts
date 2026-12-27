import { z } from 'zod'
import { knownEngine, type Crew } from '@boathouse/protocol'
import { stopAllWorkers, taskTools } from '../../tools/task.js'
import { wakeRuns } from '../../errors.js'
import { log } from '../../log.js'
import { errMsg, HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { cancelAllTyped, cancelNotice } from './cancelall.js'
import { botMessageTools } from './botmsg.js'
import { botCopyRoutes } from './botcopy.js'
import { backfillIdentity, botidRoutes, migrateIdentity, watchIdentity } from './botid.js'
import { completeExchange, exchanges, listName, listRole, mutedPairs, patchExchange, paused, pruneExchanges, setMuted } from './exchange.js'
import { rawCtx } from '../../rawctx.js'

const roleOf = (a: { role?: string; instructions: string }) => (a.role || a.instructions.split('\n').find((l) => l.trim()) || '').slice(0, 80)

const agents: PluginManifest = {
  id: 'agents',
  capabilities: ['gate'],
  halt: () => 0, // start() only reacts to agent changes (local identity fields); exchange replies and gates already check settings.halted
  childExcluded: true,
  name: 'Subagents',
  icon: 'users',
  version: '1.1.0',
  description: 'Ask or message other Bots and crews, or hand jobs to background workers',
  tools: [...taskTools, ...botMessageTools],
  hot: ['ask_bot', 'task'],
  collections: ['exchanges'],
  context(ctx, agent, has) {
    if (!has('ask_bot') && !has('message_bot') && !has('task')) return
    const bots = ctx.agents.list().filter((a) => a.kind === 'bot' && a.id !== agent.id && !a.archived).slice(0, 20)
    const crews = ctx.store<Crew>('crews').list().slice(0, 10)
    if (!bots.length && !crews.length) return
    return [
      'Other Bots (id in brackets). ask_bot {bot, question} waits for a private answer; message_bot {to, text, replyTo?} posts into their chat without waiting:',
      // Say up front which Bots can't be woken, so the Bot doesn't try ask_bot and fail mid-answer.
      ...bots.map((a) => `- ${listName(a)} [${a.id}]: ${listRole(a, roleOf(a))}${wakeRuns(ctx, a.id) ? '' : " (can't be asked or messaged: its model only runs chats the owner starts; tell the owner to ask it)"}`),
      ...(crews.length ? ['Crews you can message_bot:', ...crews.map((c) => `- ${c.name} [${c.id}]: ${c.memberIds.flatMap((m) => ctx.agents.get(m) ?? []).map(listName).join(', ')}`)] : []),
    ].join('\n')
  },
  denyTool: (ctx, t, def) => (def.name === 'ask_bot' ? paused(ctx, t.agent.id) : undefined), // before its approval card: an Allow there could not let it through
  onInterrupt: (ctx, t) => {
    const me = ctx.agents.get(t.agentId)
    if (me) for (const f of t.dropped ?? []) completeExchange(ctx, f, { id: me.id, name: me.name }, '') // a message the Stop dropped from the queue: tell its sender
  },
  turnDone: (ctx, e) => {
    if (!e.from) return
    const me = ctx.agents.get(e.agentId)
    if (me) completeExchange(ctx, e.from, { id: me.id, name: me.name }, e.text, undefined, [...new Set([...(e.sources ?? []), ...(e.chatSources ?? [])])])
  },
  // Removed plugin ids and the shipped 'coding' skill: a stored list that still names them is cleaned here, every boot (idempotent). Agents.update lets ids the Bot already stores through, so another unknown id can't block this.
  // An id that is unknown but not in the gone set (an uninstalled app, a typo) is left alone and logged: dropping it silently would lose the owner's choice. An owner-made skill that happens to be called coding is left alone.
  migrate: (ctx) => {
    migrateIdentity(ctx); pruneExchanges(ctx)
    // An ask_bot exchange's id is its task's: a restart ended the task, and its closing patch lived in the dead promise chain.
    for (const x of exchanges(ctx).list()) if (x.kind === 'ask' && x.status === 'thinking' && ctx.tasks.get(x.id)?.status !== 'running') patchExchange(ctx, x.id, { status: 'failed', note: 'The server restarted before it answered.', repliedAt: Date.now() })
    // Plugin ids are never reused. Not listed: chromectl (boathouse-browser's migrate turns it into that plugin) and deck (core/sections turns it into genui).
    const gone = new Set(['cursor', 'codex', 'coding', 'opencode', 'botintro', 'profile', 'sections'])
    const mine = ctx.skills.get('coding')?.source
    if (mine === 'builtin') ctx.skills.remove('coding')
    const dropSkill = mine === 'builtin' || mine === undefined
    for (const a of ctx.agents.list()) {
      const plugins = a.plugins?.some((p) => gone.has(p)) ? a.plugins.filter((p) => !gone.has(p)) : undefined
      const skills = dropSkill && a.skills?.includes('coding') ? a.skills.filter((k) => k !== 'coding') : undefined
      const codingEngine = a.codingEngine && !knownEngine(a.codingEngine) ? ('' as const) : undefined // a removed engine (opencode, cursor) reads as unset
      let cur = a
      if (plugins || skills || codingEngine !== undefined) {
        try { cur = rawCtx(ctx).agents.update(a.id, { ...(plugins ? { plugins } : {}), ...(skills ? { skills } : {}), ...(codingEngine !== undefined ? { codingEngine } : {}) }) } catch (e) { log.error('migrate', `[migrate] agents: ${a.id}: ${errMsg(e)}`) }
      }
      const unknown = (cur.plugins ?? []).filter((p) => !ctx.plugins.get(p) && p !== 'chromectl' && p !== 'deck')
      if (unknown.length) log.warn('migrate', `[migrate] agents: Bot "${cur.name}" (${cur.id}) lists unknown plugin id(s) ${unknown.join(', ')}; left as is, they are not removed plugins`)
    }
  },
  routes: (app, ctx) => {
    botidRoutes(app, ctx)
    botCopyRoutes(app, ctx)
    // Background tasks (the `task` tool's workers).
    app.get('/api/tasks', (c) => c.json(ctx.tasks.list(c.req.query('agentId') || undefined)))
    app.get('/api/tasks/:id/log', (c) => {
      const t = ctx.tasks.get(c.req.param('id'))
      if (!t) throw new HttpError(404, 'No such task')
      return c.json({ tail: ctx.tasks.tail(t.id) })
    })
    // `agentId` / `sessionId`: the chat the caller is stopping work for. Work of another chat is then refused.
    app.post('/api/tasks/:id/cancel', (c) => {
      const id = c.req.param('id'), agentId = c.req.query('agentId'), sessionId = c.req.query('sessionId')
      const t = ctx.tasks.get(id)
      if ((agentId && t?.agentId !== agentId) || (sessionId && t?.sessionId && t.sessionId !== sessionId)) throw new HttpError(404, 'No such task in this chat')
      return c.json({ cancelled: ctx.tasks.cancel(id) })
    })
    app.post('/api/tasks/:id/retry', (c) => c.json({ retried: ctx.tasks.retry(c.req.param('id')) }))
    app.get('/api/exchanges', (c) => {
      const bot = c.req.query('agentId') || undefined
      const crew = c.req.query('crewId') || undefined
      const members = crew ? new Set(ctx.store<Crew>('crews').get(crew)?.memberIds ?? []) : undefined
      const limit = Math.min(Math.max(Number(c.req.query('limit')) || 200, 1), 1000)
      const list = exchanges(ctx).list().filter((x) => (!bot || x.from === bot || x.to === bot) && (!members || members.has(x.from) || members.has(x.to) || x.to === crew)).reverse().slice(0, limit)
      return c.json({ exchanges: list, muted: mutedPairs(ctx) })
    })
    app.post('/api/exchanges/mute', async (c) => {
      const b = z.object({ from: z.string().max(100), to: z.string().max(100), muted: z.boolean() }).parse(await c.req.json())
      setMuted(ctx, b.from, b.to, b.muted)
      ctx.audit.log('bot_message_mute', b.from, { to: b.to, muted: b.muted })
      return c.json({ muted: mutedPairs(ctx) })
    })
    // The private side session of an ask_bot, read-only: what was asked, what it did, what it answered.
    app.get('/api/exchanges/:id/session', (c) => {
      const x = exchanges(ctx).get(c.req.param('id'))
      if (!x) throw new HttpError(404, 'No such exchange')
      const lines = ctx.msgs.load(`sub:${x.id}`).flatMap((m) => {
        if (typeof m.content === 'string') return [{ role: m.role, text: m.content }]
        return m.content.flatMap((b) => (b.type === 'text' ? [{ role: m.role, text: b.text }] : b.type === 'tool_use' ? [{ role: 'tool', text: `${b.name} ${JSON.stringify(b.input).slice(0, 300)}` }] : []))
      })
      return c.json({ exchange: x, lines })
    })
  },
  // "cancel all" must not queue behind the running worker nor wait on the model (a mid-turn send is steered or queued past `notes`): sendPrompt runs this synchronously, so the stop happens in code.
  turnRoute(ctx, { agent, req }) {
    if (!cancelAllTyped(req)) return undefined
    return cancelNotice(stopAllWorkers(ctx, agent.id))
  },
  onAgentCopy: (ctx, from, to) => { for (const m of mutedPairs(ctx)) if (m.from === from.id) setMuted(ctx, to.id, m.to, true) }, // whom the owner stopped it from messaging
  start: watchIdentity,
  booted: backfillIdentity,
  outbound: [],
  defaultEnabled: true,
  partOfCore: true,
}
export default agents
