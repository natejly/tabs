import { log } from './log.js';
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { AMBITION_LEVELS, AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_BACKGROUNDS, AVATAR_BADGES, AVATAR_EXPRESSIONS, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_HATS, AVATAR_OUTFITS, AVATAR_PROPS, AVATAR_SHAPES, BADGE_CHOICES, cleanAvatar, BLADE_PATTERNS, BROWSER_AGENTS, CODE_RUNS_ON, MODES, REACTION_EMOJI, ROLE_MAX, SSE_HEARTBEAT_MS, SSE_PING, SURFACES } from '@boathouse/protocol'
import type { Agent, AmbitionLevel, CredentialResponse, Entry, InboxList, Machine, Mode, Surface } from '@boathouse/protocol'
import { appRoutes } from './apps.js'
import { bridgeRoutes } from './bridge.js'
import { contextReport, systemPromptReport } from './context.js'
import { actorOf } from './scheduler.js'
import { denyNonOwner, isLoopback, makeAuthenticate, ownerOnly, trackSession, type Principal } from './auth.js'
import { dataRootId } from '@boathouse/protocol/dataroot'
import { pluginHealth } from './plugins/pluginhealth.js'
import type { Ctx } from './ctx.js'
import { searchAll } from './search.js'
import { contextOverride } from './settings.js'
import { hookRoutes } from './hooks.js'
import { SlotError, slotRoutes } from './slots.js'
import { feedbackLine } from './feel.js'
import { recentErrors, recordError } from './errors.js'
import { enqueueSSE } from './events.js'
import { errMsg, HttpError, uid } from './util.js'
import { redact } from './redact.js'
import { isWildcardTool, unknownTools } from './snapshot.js'
import { undoCall } from './toolpipeline.js'

export const ALLOWED_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173', 'file://']) // no 'null': sandboxed iframes send it; the packaged file:// renderer sends no Origin at all
const HALTED_MESSAGE = 'Boathouse is stopped. Resume in Settings.'

const modes = z.record(z.enum(SURFACES as [Surface, ...Surface[]]), z.enum(MODES as [Mode, ...Mode[]]))
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM')
const agentPatch = z.object({
  name: z.string().min(1).max(100),
  emoji: z.string().max(16),
  color: z.string().max(32),
  instructions: z.string().max(20_000),
  model: z.string().max(200),
  agentBox: z.string().max(200).nullable(),
  approvalModes: modes,
  plugins: z.array(z.string().min(1).max(200)).max(200),
  skills: z.array(z.string().min(1).max(64)).max(200),
  homeCrewId: z.string().min(1).max(64).nullable(),
  hidden: z.boolean(),
  markedUnread: z.boolean(),
  archived: z.boolean(),
  pauseBotMessages: z.boolean(),
  context: contextOverride,
  // `capabilities` is deliberately not patchable here: PUT /api/capabilities/:slot checks the provider exists, is ready and runs for this client.
  blade: z.enum(BLADE_PATTERNS),
  role: z.string().max(ROLE_MAX),
  roleBy: z.enum(['auto', 'owner']),
  roleFrom: z.string().max(2000),
  badge: z.enum(BADGE_CHOICES),
  ambition: z.enum(AMBITION_LEVELS as [AmbitionLevel, ...AmbitionLevel[]]),
  planMode: z.boolean(),
  browserAgent: z.enum(BROWSER_AGENTS),
  codeRunsOn: z.enum(CODE_RUNS_ON),
  browserFallbackModel: z.string().regex(/^(openai:[\w.-]{1,100})?$/),
  skipPermissions: z.boolean(),
  autoMode: z.boolean(),
  allowTools: z.array(z.string().max(200)).max(500),
  // New look fields are validated by cleanAvatar (unknown values default, a bad photo is dropped) after the classic parts are enum-checked.
  avatar: z.object({
    glyph: z.enum(AVATAR_GLYPHS), hat: z.enum(AVATAR_HATS), eyewear: z.enum(AVATAR_EYEWEAR), accessory: z.enum(AVATAR_ACCESSORIES), colors: z.object({ accent: z.enum(Object.keys(AVATAR_ACCENTS) as [keyof typeof AVATAR_ACCENTS]) }),
    shape: z.enum(AVATAR_SHAPES).optional(), expression: z.enum(AVATAR_EXPRESSIONS).optional(), blush: z.boolean().optional(), outfit: z.enum(AVATAR_OUTFITS).optional(), prop: z.enum(AVATAR_PROPS).optional(), badge: z.enum(AVATAR_BADGES).optional(), background: z.enum(AVATAR_BACKGROUNDS).optional(),
    archetype: z.string().max(24).optional(), photo: z.unknown().optional(),
  }).transform((a) => cleanAvatar(a)!),
  avatarBy: z.enum(['auto', 'owner']),
  avatarFrom: z.string().max(2000),
  proactivity: z.object({
    heartbeat: z.object({ enabled: z.boolean(), everyMinutes: z.number().int().min(30).max(1440), decisionsGate: z.boolean().optional() }),
    activeHours: z.object({ start: hhmm, end: hhmm }).nullable(),
    digestTime: hhmm.nullable(),
  }),
})
const home = (p: string): string => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p)
const installBody = z.object({ path: z.string().min(1).max(4096).transform(home), replace: z.boolean().optional() })
const importBody = z.object({ names: z.array(z.string().max(64)).max(200).optional(), replace: z.boolean().optional() })
const sendPrompt = z.object({
  agentId: z.string(),
  messageId: z.string().min(1),
  text: z.string(),
  images: z.array(z.object({ mediaType: z.string(), dataBase64: z.string() })).max(10).optional(),
  viewing: z.object({ kind: z.string().max(20), id: z.string().max(100), version: z.number().int().min(0).optional(), url: z.string().max(2000).optional(), title: z.string().max(300).optional() }).optional(),
  attachments: z.array(z.string().min(1)).max(10).optional(),
  mentions: z.array(z.object({ type: z.literal('mention'), id: z.string().min(1).max(100), name: z.string().min(1).max(100) })).max(20).optional(),
  queue: z.boolean().optional(),
  replyTo: z.string().min(1).optional(),
  voice: z.object({ model: z.enum(['auto', 'same', 'fast']), heard: z.string().max(2000).optional() }).optional(),
}).refine((b) => b.text.trim() !== '' || !!b.images?.length || !!b.attachments?.length, { path: ['text'], message: 'Write a message or attach a file' }) // an empty user turn is rejected by the model API

/** `principal` rides on the Hono context; createApp stays a plain `Hono` so plugins' sub-apps compose. */
const pc = (c: Context) => c as unknown as Context<{ Variables: { principal: Principal; eventsToken?: string } }>

/** Standing grants must name real tools (no wildcard); names already stored stay, so an older Bot still saves. */
function checkAllowTools(ctx: Ctx, agent: Agent | undefined, names: string[] | undefined, stored: string[]): void {
  const fresh = (names ?? []).filter((n) => !stored.includes(n))
  if (!fresh.length || !agent) return
  const bad = [...fresh.filter(isWildcardTool), ...unknownTools(ctx, agent, fresh.filter((n) => !isWildcardTool(n)), false)]
  if (bad.length) throw new HttpError(400, `Unknown tool(s): ${bad.join(', ')}. allowTools takes exact tool names, not wildcards.`)
}

export function createApp(ctx: Ctx, token: string): Hono {
  const app = new Hono()
  const authenticate = makeAuthenticate(ctx, token)

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: redact(err.message) }, err.status)
    if (err instanceof SlotError) return c.json({ error: 'provider_unavailable', message: redact(err.message) }, 503)
    if (err instanceof z.ZodError) return c.json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }, 400)
    if (err instanceof SyntaxError) return c.json({ error: 'Invalid JSON body' }, 400)
    recordError(err, { source: 'http', scope: 'http' })
    return c.json({ error: 'Internal error' }, 500)
  })

  app.use('*', cors({ origin: (o) => (ALLOWED_ORIGINS.has(o) ? o : null), allowHeaders: ['Authorization', 'Content-Type', 'X-Boathouse-Client'], allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] }))

  app.get('/health', (c) => c.json({ ok: true, ...(isLoopback(c) ? { dataRootId: dataRootId(ctx.cfg.dataRoot), ...pluginHealth(ctx) } : {}) }))
  hookRoutes(app, ctx) // unauthenticated besides /health and plugin `publicRoutes`; gated by its own secret and a Settings switch
  for (const p of ctx.plugins.list()) p.publicRoutes?.(app, ctx) // each authenticates itself (pairing code)
  app.route('/uc', bridgeRoutes(ctx.bridge, (kind, data) => ctx.audit.log(kind, undefined, data))) // machine-credential auth, not the owner token

  // H6: failures are audited with path only, never the presented token.
  const deny = (c: Context) => {
    ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: new URL(c.req.url).pathname })
    return c.json({ error: 'unauthorized' }, 401)
  }
  const bearer = (c: Context) => c.req.header('authorization')?.replace(/^Bearer /, '')
  app.use('/api/*', async (c, next) => {
    const p = authenticate(bearer(c))
    if (!p) return deny(c)
    pc(c).set('principal', p)
    await next()
  })
  // EventSource can't set headers, so it trades its bearer for a 30s single-use ticket (never the token) in the URL.
  const tickets = new Map<string, { token: string; exp: number }>()
  app.post('/api/events/ticket', (c) => {
    const now = Date.now()
    for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k)
    if (tickets.size >= 1000) return c.json({ error: 'busy' }, 429)
    const ticket = crypto.randomBytes(24).toString('hex')
    tickets.set(ticket, { token: bearer(c)!, exp: now + 30_000 })
    return c.json({ ticket })
  })
  /** The credential for /events: Authorization header, else a ticket. Never ?token=: tokens in URLs leak into logs. */
  const eventsToken = (c: Context): string | undefined => {
    const h = bearer(c)
    if (h) return h
    const tk = c.req.query('ticket')
    if (tk) { const t = tickets.get(tk); tickets.delete(tk); return t && t.exp >= Date.now() ? t.token : undefined }
    return undefined
  }
  app.use('/events', async (c, next) => {
    const presented = eventsToken(c)
    pc(c).set('eventsToken', presented)
    const p = authenticate(presented)
    if (!p) return deny(c)
    pc(c).set('principal', p)
    await next()
  })

  // ---- SSE ----
  app.get('/events', (c) => {
    const agentId = c.req.query('agentId') || undefined
    const since = Number(c.req.query('since')) || 0
    const wantsActivity = c.req.query('activity') === '1' // simple chat only; Dev mode shows the real thinking instead
    const presented = pc(c).get('eventsToken')
    return streamSSE(c, async (stream) => {
      if (wantsActivity) { ctx.hub.activityViewers++; stream.onAbort(() => void ctx.hub.activityViewers--) }
      const send = enqueueSSE((event, data) => stream.writeSSE({ event, data }))
      // Subscribe and replay in one synchronous block so nothing is missed or duplicated.
      const off = ctx.hub.subscribe((ch, p) => {
        if ((ch === 'entry' || ch === 'toolinput') && agentId && (p as Entry).agentId !== agentId) return
        if (ch === 'activity' && !wantsActivity) return
        send(ch, p)
      })
      stream.onAbort(off)
      stream.onAbort(trackSession(ctx, pc(c).get('principal'), () => stream.abort())) // revoke ends it now; the heartbeat recheck below is the backstop
      for (const e of ctx.tx.since(since, agentId)) send('entry', e)
      while (!stream.aborted) {
        await stream.sleep(Number(process.env.BOATHOUSE_SSE_HEARTBEAT_MS) || SSE_HEARTBEAT_MS) // env override is for tests only
        if (stream.aborted || !authenticate(presented)) break // revoked: the stream ends within one heartbeat
        if (!stream.aborted) await send.after(() => stream.write(`event: ${SSE_PING}\ndata: {}\n\n`))
      }
    })
  })

  // ---- agents ----
  app.get('/api/agents', (c) => c.json(ctx.agents.list()))
  app.get('/api/agents/previews', (c) => c.json(ctx.tx.lastTexts()))
  app.get('/api/agents/failed', (c) => c.json(ctx.tx.lastFailed()))
  app.post('/api/agents', async (c) => {
    const input = agentPatch.partial().parse(await c.req.json())
    checkAllowTools(ctx, ctx.agents.list().find((x) => x.isMain), input.allowTools, [])
    const a = ctx.agents.create(input)
    for (const p of ctx.plugins.list()) void Promise.resolve().then(() => p.onAgentCreate?.(ctx, a, input)).catch((e) => log.error('plugin', `[plugin ${p.id}] onAgentCreate failed: ${errMsg(e)}`))
    return c.json(a, 201)
  })
  app.patch('/api/agents/:id', async (c) => {
    const raw = await c.req.json()
    // E22: a paired device reads autonomy but never raises it.
    if (raw && typeof raw === 'object' && ['skipPermissions', 'autoMode', 'allowTools', 'approvalModes', 'autonomy', 'autonomyOverride'].some((k) => k in raw)) { const no = denyNonOwner(c); if (no) return no }
    const patch = agentPatch.partial().parse(raw)
    const cur = ctx.agents.get(c.req.param('id'))
    checkAllowTools(ctx, cur, patch.allowTools, cur?.allowTools ?? [])
    const out = ctx.agents.update(c.req.param('id'), patch)
    // Who flipped Skip/Auto/grants: a paired phone and the Mac look the same in the state, so record the principal (P10).
    for (const k of ['skipPermissions', 'autoMode', 'allowTools', 'approvalModes'] as const) {
      if (patch[k] !== undefined && JSON.stringify(cur?.[k] ?? null) !== JSON.stringify(out[k] ?? null)) ctx.audit.log('agent_mode_change', out.id, { field: k, from: cur?.[k] ?? null, to: out[k] ?? null, principal: pc(c).get('principal').kind })
    }
    return c.json(out)
  })
  app.delete('/api/agents/:id', async (c) => {
    const id = c.req.param('id')
    const a = ctx.agents.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    if (a.isMain) throw new HttpError(400, 'The main Bot cannot be deleted')
    ctx.loop.interrupt(id)
    for (const r of ctx.scheduler.list(id)) ctx.scheduler.remove(r.id)
    for (const p of ctx.plugins.list()) {
      try { await p.onAgentDelete?.(ctx, id) } catch (e) { log.error('plugin', `[plugin ${p.id}] onAgentDelete failed: ${errMsg(e)}`) }
    }
    ctx.agents.remove(id)
    return c.json({ ok: true })
  })
  app.post('/api/agents/:id/fresh', (c) => c.json(ctx.agents.fresh(c.req.param('id'))))
  app.get('/api/agents/:id/transcript', (c) => {
    const id = c.req.param('id')
    if (!ctx.agents.get(id) && !ctx.plugins.threadDriver(id)) throw new HttpError(404, 'No such agent')
    const before = c.req.query('before')
    return c.json({ entries: ctx.tx.page(id, before ? Number(before) : undefined, Number(c.req.query('limit')) || 100, c.req.query('sessionId') || undefined) })
  })
  app.get('/api/agents/:id/context', async (c) => {
    const a = ctx.agents.get(c.req.param('id'))
    if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    return c.json(await contextReport(ctx, a))
  })
  // Dev mode: the exact system prompt blocks for this Bot.
  app.get('/api/agents/:id/context/system', async (c) => {
    const a = ctx.agents.get(c.req.param('id'))
    if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    return c.json(await systemPromptReport(ctx, a))
  })
  // Dev mode › Context live preview: the prompt's weight under unsaved settings.
  app.post('/api/agents/:id/context/preview', async (c) => {
    const a = ctx.agents.get(c.req.param('id'))
    if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    return c.json(await contextReport(ctx, a, contextOverride.parse(await c.req.json())))
  })

  // ---- runs ----
  app.post('/api/sendPrompt', async (c) => {
    const body = sendPrompt.parse(await c.req.json())
    if (ctx.settings.get().halted) throw new HttpError(409, HALTED_MESSAGE) // H7
    return c.json(await ctx.loop.sendPrompt(body))
  })
  // H7 kill switch. Order matters: halt first so nothing new starts while we tear down.
  app.post('/api/stop-all', (c) => {
    ctx.settings.setHalted(true)
    const loop = ctx.loop as unknown as { interruptAll?(): unknown }
    const deny = () => ctx.approvals.denyAll('Stopped by the kill switch', 'stop-all')
    // Before the aborts, or they settle these cards as 'interrupted' by 'user', uncounted. Nothing here awaits, so a denied tool can't resume until its run is aborted too.
    let deniedApprovals = 0
    try { deniedApprovals = deny() } catch (e) { log.error('plugin', `[stop-all] denyAll failed: ${errMsg(e)}`) } // the rest of the kill switch must still run
    let interrupted: unknown
    try { interrupted = loop.interruptAll?.() } catch (e) { log.error('plugin', `[stop-all] interruptAll failed: ${errMsg(e)}`) } // the rest of the kill switch must still run
    deniedApprovals += deny() // and any card raised during teardown
    let pausedRoutines = 0
    for (const r of ctx.scheduler.list()) if (!r.paused) (ctx.scheduler.update(r.id, { paused: true, pausedBy: 'halt' }), pausedRoutines++)
    ctx.audit.log('kill_switch', undefined, { action: 'stop-all', interrupted: interrupted ?? null, deniedApprovals, pausedRoutines, ...actorOf(pc(c)) })
    return c.json({ halted: true, deniedApprovals, pausedRoutines })
  })
  app.post('/api/resume', async (c) => {
    const no = denyNonOwner(c); if (no) return no // E22: lifting the kill switch is the owner's call
    const body = (await c.req.json().catch(() => null)) as { resumeHaltPaused?: unknown } | null
    ctx.settings.setHalted(false)
    ctx.usage.clearPauses()
    // E29: only routines Stop all paused; owner-paused ones stay paused.
    const haltPausedRoutineIds = ctx.scheduler.list().filter((r) => r.paused && r.pausedBy === 'halt').map((r) => r.id)
    if (body?.resumeHaltPaused === true) for (const id of haltPausedRoutineIds) ctx.scheduler.update(id, { paused: false })
    const stillPaused = ctx.scheduler.list().filter((r) => r.paused).map((r) => r.id) // otherwise routines stay paused until resumed one by one
    ctx.audit.log('kill_switch', undefined, { action: 'resume', stillPausedRoutines: stillPaused.length, resumedHaltPaused: body?.resumeHaltPaused === true ? haltPausedRoutineIds.length : 0, ...actorOf(pc(c)) })
    return c.json({ halted: false, pausedRoutineIds: stillPaused, haltPausedRoutineIds })
  })
  app.post('/api/agents/:id/prewarm', async (c) => {
    const id = c.req.param('id')
    if (!ctx.agents.get(id)) throw new HttpError(404, 'No such agent')
    if (ctx.settings.get().halted) return c.json({ ok: false, skipped: 'halted' })
    const loop = ctx.loop as unknown as { prewarm?(id: string): unknown }
    void Promise.resolve(loop.prewarm?.(id)).catch(() => {}) // debounced inside the loop; never blocks the UI
    return c.json({ ok: true })
  })
  app.get('/api/usage', (c) => c.json(ctx.usage.report(Math.min(Math.max(Number(c.req.query('days')) || 7, 1), 90))))
  app.get('/api/loop-log', (c) => c.json({ lines: ctx.trace.tail(Math.min(Math.max(Number(c.req.query('n')) || 200, 1), 2000)).map((l) => redact(l)) }))
  app.get('/api/errors', (c) => c.json({ errors: recentErrors() }))
  app.post('/api/errors', async (c) => {
    const b = z.object({ source: z.enum(['renderer', 'main', 'server-exit']), msg: z.string(), stack: z.string().optional(), botId: z.string().optional() }).parse(await c.req.json())
    recordError(b.msg.slice(0, 2000), { source: b.source, scope: 'client', botId: b.botId, fields: b.stack ? { stack: b.stack.slice(0, 8000) } : undefined })
    return c.json({ ok: true })
  })
  app.get('/api/search', async (c) => c.json({ hits: await searchAll(ctx, c.req.query('q') ?? '', { semantic: c.req.query('semantic') === '1' }) }))
  app.get('/api/audit', (c) =>
    c.json(ctx.audit.list({ agentId: c.req.query('agentId') || undefined, limit: Number(c.req.query('limit')) || 200, before: c.req.query('before') || undefined })),
  )
  app.post('/api/undo/:entryId', async (c) => c.json({ ok: true, result: await undoCall(ctx, c.req.param('entryId')) }))
  app.post('/api/entries/:entryId/reactions', async (c) => {
    const { emoji, on } = z.object({ emoji: z.enum(REACTION_EMOJI), on: z.boolean() }).parse(await c.req.json())
    const e = ctx.tx.get(c.req.param('entryId'))
    if (!e || (e.body.kind !== 'user_message' && e.body.kind !== 'assistant_text')) throw new HttpError(404, 'No such message')
    const had = (e.body.reactions ?? []).some((r) => r.emoji === emoji && r.by === 'owner')
    const rest = (e.body.reactions ?? []).filter((r) => !(r.emoji === emoji && r.by === 'owner'))
    const updated = ctx.tx.update(e.entryId, { reactions: on ? [...rest, { emoji, by: 'owner' as const, at: Date.now() }] : rest })
    // Warm emoji: the Bot sees a notice at the start of its next turn. Others: a hidden turn it may answer with no text.
    const bot = e.authorAgentId ?? e.agentId
    if (on && !had && e.body.kind === 'assistant_text' && ctx.agents.get(bot)?.kind === 'bot') {
      if (e.body.plain || ['❤️', '😂', '🎉', '🙏'].includes(emoji)) ctx.suggestions.addNotice(bot, `Owner reacted ${emoji} to your message "${e.body.text.slice(0, 80)}"`)
      else if (!ctx.settings.get().halted)
        void ctx.loop.sendPrompt({
          agentId: bot, messageId: uid(), hidden: true, initiator: 'user', why: `Owner reacted ${emoji}`,
          text: `<reaction emoji="${emoji}" message_id="${e.entryId}">${e.body.text.slice(0, 300).replaceAll('<', '‹')}</reaction>\nThe owner reacted to your message above. 👍/✅ on a question, plan or proposal means yes/approved: go ahead and do it now without asking again. 👎/❓ means something was off: briefly ask what to change, or retry with a fixed answer if the problem is obvious. 👀/😮 or a reaction on a message that asked nothing: usually no reply is needed. If no reply is needed, end the turn with no text at all.`,
        }).catch((err) => log.error('server', 'reaction turn failed', { extra: errMsg(err) }))
    }
    return c.json({ entry: updated })
  })
  app.post('/api/entries/:entryId/feedback', async (c) => {
    const { vote, note } = z.object({ vote: z.enum(['up', 'down']).nullable(), note: z.string().max(500).optional() }).parse(await c.req.json())
    const e = ctx.tx.get(c.req.param('entryId'))
    if (!e || e.body.kind !== 'assistant_text') throw new HttpError(404, 'No such reply')
    const updated = ctx.tx.update(e.entryId, { feedback: vote ? { vote, ...(note?.trim() ? { note: note.trim().slice(0, 240) } : {}) } : undefined })
    const line = vote ? feedbackLine(vote, note ?? '', e.body.text) : undefined
    const bot = e.authorAgentId ?? e.agentId
    if (line && ctx.agents.get(bot)?.kind === 'bot') {
      try {
        const store = ctx.slots.get('memory', { agent: ctx.agents.get(bot) })
        const have = await store.list({ agentId: bot, scope: 'bot' })
        if (!have.some((l) => l.text === line)) await store.note(bot, line, { scope: 'bot', source: 'owner' })
      } catch (err) { if (!(err instanceof SlotError)) log.error('feedback', '[feedback] memory skipped', { extra: errMsg(err) }) }
    }
    return c.json({ entry: updated })
  })
  app.post('/api/interrupt', async (c) => {
    const { agentId, messageId } = z.object({ agentId: z.string(), messageId: z.string().optional() }).parse(await c.req.json())
    return c.json({ hadActiveRun: ctx.loop.interrupt(agentId, messageId) })
  })
  app.get('/api/approvals', (c) => c.json(ctx.approvals.pending()))
  app.post('/api/approvals/deny-all', (c) => c.json({ denied: ctx.approvals.denyAll('Cleared by the owner') }))
  const HASH = z.string().regex(/^[0-9a-f]{64}$/)
  app.post('/api/approvals/:id/rule', async (c) => {
    const no = denyNonOwner(c); if (no) return no // writes autoReview
    return c.json(ctx.approvals.makeRule(c.req.param('id'), z.object({ actionHash: HASH }).parse(await c.req.json()).actionHash))
  })
  app.post('/api/approvals/:id/resolve', async (c) => {
    const { resolution, actionHash, proof, edits } = z.object({ actionHash: HASH, resolution: z.enum(['allow-once', 'deny', 'always', 'always-chat']), proof: z.string().max(200).optional(), edits: z.record(z.unknown()).optional() }).parse(await c.req.json())
    if (!(await ctx.approvals.resolve(c.req.param('id'), resolution, proof, edits, actionHash, pc(c).get('principal').kind === 'owner' ? 'owner' : 'device'))) throw new HttpError(404, 'No pending approval with that id')
    return c.json({ ok: true })
  })

  app.get('/api/agents/:id/chat-rules', (c) => c.json(ctx.approvals.chatRulesFor(c.req.param('id'))))
  app.delete('/api/agents/:id/chat-rules/:ruleId', (c) => {
    if (!ctx.approvals.revokeChatRule(c.req.param('id'), c.req.param('ruleId'))) throw new HttpError(404, 'No such rule')
    return c.json({ ok: true })
  })

  // ---- tasks / routines / memories / library ----
  app.get('/api/tasks', (c) => c.json(ctx.tasks.list(c.req.query('agentId') || undefined)))
  app.get('/api/tasks/:id/log', (c) => {
    const t = ctx.tasks.get(c.req.param('id'))
    if (!t) throw new HttpError(404, 'No such task')
    return c.json({ tail: ctx.tasks.tail(t.id) })
  })
  app.post('/api/tasks/:id/cancel', (c) => c.json({ cancelled: ctx.tasks.cancel(c.req.param('id')) }))
  app.post('/api/tasks/:id/retry', (c) => c.json({ retried: ctx.tasks.retry(c.req.param('id')) }))


  // ---- plugins (P3) / skills (K) / suggestions (S) ----
  app.get('/api/plugins', (c) => {
    const id = c.req.query('agentId')
    const agent = id ? ctx.agents.get(id) : ctx.agents.list().find((a) => a.isMain)
    if (id && !agent) throw new HttpError(404, 'No such agent')
    return c.json(ctx.plugins.catalog(agent))
  })

  appRoutes(app, ctx)
  slotRoutes(app, ctx)

  app.get('/api/skills', (c) => (ctx.skills.list().forEach((s) => ctx.skills.verified(s.name)), c.json(ctx.skills.list()))) // re-checks pins so a changed folder shows as such
  app.post('/api/skills/install', async (c) => {
    const no = denyNonOwner(c); if (no) return no
    const b = installBody.parse(await c.req.json())
    if (!path.isAbsolute(b.path)) throw new HttpError(400, 'Install failed because the path must be absolute.')
    const s = ctx.skills.installFromPath(b.path, 'folder', b.replace)
    ctx.audit.log('skill_installed', undefined, { name: s.name, source: 'folder', hash: s.hash })
    return c.json(s, 201)
  })
  const importClaude = async (names: string[] | undefined, replace?: boolean) => {
    if (!names) return { candidates: ctx.skills.claudeCandidates() }
    const r = ctx.skills.importClaude(names, replace)
    for (const s of r.installed) ctx.audit.log('skill_installed', undefined, { name: s.name, source: 'claude', hash: s.hash })
    return r
  }
  app.get('/api/skills/import-claude', async (c) => c.json(await importClaude(undefined)))
  app.post('/api/skills/import-claude', async (c) => {
    const b = importBody.parse(await c.req.json().catch(() => ({})))
    return c.json(await importClaude(b.names, b.replace))
  })
  app.get('/api/skills/:name', (c) => (ctx.skills.verified(c.req.param('name')), c.json(ctx.skills.detail(c.req.param('name')))))
  app.post('/api/skills/:name/accept-changes', (c) => {
    const s = ctx.skills.acceptChanges(c.req.param('name'))
    ctx.audit.log('skill_repinned', undefined, { name: s.name, hash: s.hash })
    return c.json(s)
  })
  app.delete('/api/skills/:name', (c) => {
    const name = c.req.param('name')
    const src = ctx.skills.get(name)?.source
    if (src?.includes(':')) throw new HttpError(400, `This skill belongs to ${src}. Remove that package in Settings > Plugins instead.`)
    ctx.skills.remove(name)
    for (const a of ctx.agents.list()) if (a.skills?.includes(name)) ctx.agents.update(a.id, { skills: a.skills.filter((n) => n !== name) })
    return c.json({ ok: true })
  })

  // ---- inbox: everything waiting on the owner ----
  app.get('/api/inbox', (c) =>
    c.json({ items: ctx.inbox.list({ agentId: c.req.query('agentId') || undefined, crewId: c.req.query('crewId') || undefined, includeArchived: c.req.query('includeArchived') === '1' }), unread: ctx.inbox.unread() } satisfies InboxList),
  )
  app.post('/api/inbox/read-all', (c) => (ctx.inbox.markAllRead(), c.json({ ok: true })))
  app.post('/api/inbox/:id/read', async (c) => c.json(ctx.inbox.markRead(c.req.param('id'), z.object({ read: z.boolean() }).parse(await c.req.json()).read)))
  app.post('/api/inbox/:id/archive', async (c) => c.json(ctx.inbox.archive(c.req.param('id'), z.object({ archived: z.boolean() }).parse(await c.req.json()).archived)))
  app.delete('/api/inbox/:id', (c) => (ctx.inbox.del(c.req.param('id')), c.json({ ok: true })))
  app.post('/api/inbox/:id/action', async (c) => {
    const ran = await ctx.inbox.act(c.req.param('id'), z.object({ action: z.string().min(1).max(100) }).parse(await c.req.json()).action, { owner: pc(c).get('principal')?.kind === 'owner' })
    return c.json({ ok: true, already: !ran })
  })

  app.get('/api/suggestions', (c) => {
    const status = c.req.query('status')
    return c.json(ctx.suggestions.list(c.req.query('agentId') || undefined, status === 'open' || status === 'accepted' || status === 'dismissed' ? status : undefined))
  })
  app.post('/api/suggestions/:id/accept', async (c) => c.json(await ctx.suggestions.accept(c.req.param('id'))))
  app.post('/api/suggestions/:id/dismiss', (c) => c.json(ctx.suggestions.dismiss(c.req.param('id'))))

  // ---- settings / machines / bridge credential ----
  app.get('/api/settings', (c) => c.json(ctx.settings.get()))
  app.put('/api/settings', async (c) => {
    const before = ctx.settings.get() as unknown as Record<string, unknown>
    // Clients PUT the whole Settings back; engines change only through /api/capabilities (validated against readiness and platform).
    const raw = (await c.req.json()) as unknown
    // E22: a device may PUT the page back, but not change the trust fields (compared to stored: clients send whole Settings).
    if (pc(c).get('principal').kind !== 'owner' && raw && typeof raw === 'object') {
      const j = JSON.stringify
      const r = raw as Record<string, unknown> & { assistant?: Record<string, unknown> }
      const b = before as Record<string, unknown> & { assistant?: Record<string, unknown> }
      const top = ['customProviders', 'trustedDomains', 'toolPolicy', 'approvalModes', 'autonomy', 'autonomyOverride', 'halted', 'autoReview', 'disabledPlugins'].some((k) => r[k] !== undefined && j(r[k]) !== j(b[k]))
      if (top || (r.assistant && ['danger', 'decide'].some((k) => r.assistant![k] !== undefined && j(r.assistant![k]) !== j(b.assistant?.[k])))) return c.json({ error: 'Only the home device can do that' }, 403)
    }
    const next = ctx.settings.put(raw && typeof raw === 'object' ? Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'capabilities')) : raw)
    const changes: Record<string, { from: unknown; to: unknown }> = {}
    for (const [k, to] of Object.entries(next)) if (JSON.stringify(before[k]) !== JSON.stringify(to)) changes[k] = { from: before[k], to }
    if (Object.keys(changes).length) ctx.audit.log('settings_change', undefined, { changes })
    return c.json(next)
  })
  app.get('/api/machines', (c) => c.json(ctx.bridge.listMachines() satisfies Machine[]))
  /** A paired computer mints only its own daemon credential; the owner may mint any. */
  app.post('/api/uc/credential', async (c) => {
    const b = z.object({ machineId: z.string().min(1).max(200), label: z.string().max(200) }).parse(await c.req.json())
    const who = pc(c).get('principal')
    if (who.kind !== 'owner' && b.machineId !== who.deviceId) return c.json({ error: 'A device can only mint its own credential' }, 403)
    return c.json({ credential: ctx.bridge.mintCredential(b.machineId, b.label) } satisfies CredentialResponse)
  })

  // Plugin routes: mounted last, and every path they claim gets the auth check (even outside /api).
  const seen = new Map<string, string>()
  const sub = new Hono()
  for (const p of ctx.plugins.list()) {
    if (!p.routes) continue
    const mine = new Hono()
    try { p.routes(mine, ctx) } catch (e) { log.error('plugin', `[routes] ${p.id}:`, { extra: errMsg(e) }); continue } // one broken plugin must not keep the server from serving
    for (const r of mine.routes) {
      const key = `${r.method} ${r.path}`
      if (seen.has(key)) throw new Error(`route ${key} declared by both ${seen.get(key)} and ${p.id}`)
      seen.set(key, p.id)
    }
    sub.route('/', mine)
  }
  for (const path of new Set(sub.routes.map((r) => r.path))) {
    app.use(path, async (c, next) => {
      const p = authenticate(bearer(c))
      if (!p) return deny(c)
      pc(c).set('principal', p)
      await next()
    })
  }
  app.route('/', sub)

  return app
}
