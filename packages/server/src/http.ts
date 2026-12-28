import { log } from './log.js';
import crypto from 'node:crypto'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { AMBITION_LEVELS, AUTONOMY_LEVELS, AVATAR_ACCENTS, AVATAR_ACCESSORIES, AVATAR_BACKGROUNDS, AVATAR_BADGES, AVATAR_EXPRESSIONS, AVATAR_EYEWEAR, AVATAR_GLYPHS, AVATAR_HATS, AVATAR_OUTFITS, AVATAR_PROPS, AVATAR_SHAPES, BADGE_CHOICES, CLI_VIA, cleanAvatar, BLADE_PATTERNS, CODE_ENGINES, CODE_RUNS_ON, RUN_ON, MODES, OWNER_AGENT_FIELDS, OWNER_ASSISTANT_KEYS, OWNER_LOOP_KEYS, MESSAGE_FILES, MESSAGE_IMAGES, OWNER_SETTINGS_KEYS, REACTION_EMOJI, isCodeScope, ROLE_MAX, SSE_ENC_DELTA, SSE_ENC_PARAM, SSE_HEARTBEAT_MS, SSE_PING, SSE_RESYNC, SURFACES } from '@tabs/protocol'
import type { Agent, ViewingRef, AmbitionLevel, Entry, Mode, Surface } from '@tabs/protocol'
import { appRoutes } from './apps.js'
import { bridgeRoutes } from './bridge.js'
import { contextReport } from './context.js'
import { actorOf } from './scheduler.js'
import { actAs } from './actor.js'
import { ensureCliToken } from './config.js'
import { ownerSeen } from './ownerseen.js'
import { appOwner, relayedAsPhone, browserGuard, clientKey, cliMayCall, isCli, denyCli, denyNonApp, denyNonOwner, isLoopback, localPort, makeAuthenticate, ownerDirect, ownerOnly, recheckToken, scopeAllows, trackSession, type Principal } from './auth.js'
import { dataRootId } from '@tabs/protocol/dataroot'
import { healthProof } from '@tabs/protocol/serverproof'
import { buildInfo } from './buildInfo.js'
import { pluginHealth } from './plugins/pluginhealth.js'
import type { PluginManifest } from './plugins/types.js'
import type { Ctx } from './ctx.js'
import { searchAll } from './search.js'
import { contextOverride } from './settings.js'
import { SlotError, slotRoutes } from './slots.js'
import { feedbackLine } from './feel.js'
import { recentErrors, recordError } from './errors.js'
import { enqueueSSE, entrySender, SSE_HEADERS } from './events.js'
import { errMsg, HttpError, uid } from './util.js'
import { redact } from './redact.js'
import { isStreamedUpload } from './uploads/multipart.js'
import { isWildcardTool, unknownTools } from './snapshot.js'
import { undoCall } from './toolpipeline.js'

/** The largest /api/* body a route may hold in memory (JSON, or raw bytes). Files go through the routes that stream to disk, which have no size limit. */
const MAX_API_BODY = 64 * 1024 * 1024
const BODY_TOO_LARGE = 'That is too large to send in one request (over 64 MB). Attach it as a file instead.'
export const ALLOWED_ORIGINS = new Set(['http://localhost:5173', 'http://127.0.0.1:5173', 'file://']) // no 'null': sandboxed iframes send it; the packaged file:// renderer sends no Origin at all
const HALTED_MESSAGE = 'Tabs is stopped. Resume in Settings.'

const modes = z.record(z.enum(SURFACES as [Surface, ...Surface[]]), z.enum(MODES as [Mode, ...Mode[]]))
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'expected HH:MM')
/** E22: fields a paired device reads but never writes (autonomy, grants, skills, which engine/computer/plugins a Bot runs with). */
const AGENT_OWNER_FIELDS = OWNER_AGENT_FIELDS // shared with the plugin scope guard (plugins/scope.ts)
/** proactivity.heartbeat.decisionsGate is owner-only, compared to the stored value because iOS sends the whole `proactivity`. */
const gateOf = (p: unknown): unknown => ((p as { heartbeat?: { decisionsGate?: unknown } } | undefined)?.heartbeat)?.decisionsGate
const touchesOwnerFields = (raw: unknown, cur?: Agent) => !!raw && typeof raw === 'object' && (AGENT_OWNER_FIELDS.some((k) => k in raw) || (gateOf((raw as Record<string, unknown>).proactivity) !== undefined && !!gateOf((raw as Record<string, unknown>).proactivity) !== !!gateOf(cur?.proactivity)))
/** Plugins guard their own settings namespaces: a paired device may only tighten them. */
function loosens(raw: Record<string, unknown>, before: Record<string, unknown>, plugins: readonly PluginManifest[]): boolean {
  for (const p of plugins) for (const [key, isLooser] of Object.entries(p.deviceLoosens ?? {})) { const n = raw[key]; if (n && typeof n === 'object' && isLooser(n as Record<string, unknown>, (before[key] ?? {}) as Record<string, unknown>)) return true }
  return false
}
const agentPatch = z.object({
  name: z.string().min(1).max(100),
  emoji: z.string().max(16),
  color: z.string().max(32),
  instructions: z.string().max(20_000),
  model: z.string().max(200),
  agentBox: z.string().max(200).nullable(),
  runOn: z.enum(RUN_ON).nullable(),
  approvalModes: modes,
  plugins: z.array(z.string().min(1).max(200)).max(200),
  skills: z.array(z.string().min(1).max(64)).max(200),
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
  codeRunsOn: z.enum(CODE_RUNS_ON),
  codingEngine: z.enum(['', ...CODE_ENGINES]),
  codingModel: z.string().max(120),
  skipPermissions: z.boolean(),
  autonomy: z.enum(AUTONOMY_LEVELS),
  autoMode: z.boolean(),
  lasting: z.boolean(),
  allowTools: z.array(z.string().max(200)).max(500),
  // New look fields are validated by cleanAvatar (unknown values default, a bad photo is dropped) after the classic parts are enum-checked.
  avatar: z.object({
    glyph: z.enum(AVATAR_GLYPHS), hat: z.enum(AVATAR_HATS), eyewear: z.enum(AVATAR_EYEWEAR), accessory: z.enum(AVATAR_ACCESSORIES), colors: z.object({ accent: z.enum(Object.keys(AVATAR_ACCENTS) as [keyof typeof AVATAR_ACCENTS]) }),
    shape: z.enum(AVATAR_SHAPES).optional(), expression: z.enum(AVATAR_EXPRESSIONS).optional(), blush: z.boolean().optional(), outfit: z.enum(AVATAR_OUTFITS).optional(), prop: z.enum(AVATAR_PROPS).optional(), badge: z.enum(AVATAR_BADGES).optional(), background: z.enum(AVATAR_BACKGROUNDS).optional(),
    archetype: z.string().max(24).optional(), photo: z.unknown().optional(),
    mate: z.unknown().optional(), // Crewmate look: shape and color are checked by cleanAvatar (unknown parts default)
  }).transform((a) => cleanAvatar(a)!),
  avatarBy: z.enum(['auto', 'owner']),
  avatarFrom: z.string().max(2000),
  proactivity: z.object({
    heartbeat: z.object({ enabled: z.boolean(), everyMinutes: z.number().int().min(30).max(1440), decisionsGate: z.boolean().optional() }),
    activeHours: z.object({ start: hhmm, end: hhmm }).nullable(),
    digestTime: hhmm.nullable(),
  }),
})
/** The ref http knows (kind/id/version/url/title) plus whatever each plugin's `parseViewing` validates; other keys are dropped. */
const viewingOf = (ctx: Ctx, { kind, id, version, url, title, ...raw }: ViewingRef & Record<string, unknown>): ViewingRef =>
  ctx.plugins.list().reduce<ViewingRef>((ref, p) => ({ ...ref, ...p.parseViewing?.(raw) }), { kind, id, ...(version !== undefined ? { version } : {}), ...(url !== undefined ? { url } : {}), ...(title !== undefined ? { title } : {}) })
const sendPrompt = z.object({
  agentId: z.string(),
  messageId: z.string().min(1),
  text: z.string().max(1_000_000),
  images: z.array(z.object({ mediaType: z.string(), dataBase64: z.string() })).max(MESSAGE_IMAGES, `Up to ${MESSAGE_IMAGES} pictures can sit in the message itself; attach the rest as files`).optional(),
  viewing: z.object({ kind: z.string().max(20), id: z.string().max(100), version: z.number().int().min(0).optional(), url: z.string().max(2000).optional(), title: z.string().max(300).optional() }).passthrough().optional(), // a plugin's own fields are validated by its `parseViewing` hook
  attachments: z.array(z.string().min(1)).max(MESSAGE_FILES, `One message can carry up to ${MESSAGE_FILES} files; send the rest in another message`).optional(),
  mentions: z.array(z.object({ type: z.literal('mention'), id: z.string().min(1).max(100), name: z.string().min(1).max(100) })).max(20).optional(),
  queue: z.boolean().optional(),
  now: z.boolean().optional(),
  parallel: z.boolean().optional(),
  replyTo: z.string().min(1).optional(),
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

const appCors = () => cors({ origin: (o) => (ALLOWED_ORIGINS.has(o) ? o : null), allowHeaders: ['Authorization', 'Content-Type', 'X-Boathouse-Client'], allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] })
const guardBrowsers = async (c: Context, next: () => Promise<void>) => { const no = browserGuard(c, ALLOWED_ORIGINS); if (no) return c.json(no, 403); await next() }
const cliTokenOf = (ctx: Ctx): string | undefined => { try { return ensureCliToken(ctx.cfg.dataRoot) } catch { return undefined } } // no file, no CLI access: fail closed

/** `?proof=<nonce>`: loopback callers get HMAC(cli token, nonce), which only the server that owns this data root can compute. The desktop app and the `tabs` command check it before they send any token. */
const health = (ctx: Ctx, cliToken: string | undefined) => (c: Context) => {
  const nonce = c.req.query('proof')
  const proof = nonce && cliToken && isLoopback(c) && nonce.length <= 200 ? healthProof(cliToken, localPort(c) ?? '', nonce) : undefined
  return c.json({ ok: true, ...(isLoopback(c) ? { dataRootId: dataRootId(ctx.cfg.dataRoot), ...buildInfo(), ...pluginHealth(ctx), ...(proof ? { proof } : {}) } : {}) })
}

/** What a server on hold serves (TABS_HOLD_FILE): whether it is there and how far it got. Everything else, before any sign-in, is "not now". */
export function createHoldApp(ctx: Ctx): Hono {
  const app = new Hono()
  app.use('*', guardBrowsers)
  app.use('*', appCors())
  app.get('/health', health(ctx, cliTokenOf(ctx)))
  app.get('/ready', (c) => c.json({ state: ctx.boot.phase, reasons: [] }, 503))
  app.all('*', (c) => c.json({ error: 'Tabs is being updated and will be back in a moment.' }, 503, { 'Retry-After': '5' }))
  return app
}

export function createApp(ctx: Ctx, token: string): Hono {
  const app = new Hono()
  const cliToken = cliTokenOf(ctx)
  const authenticate = makeAuthenticate(ctx, token, { scoped: true, ...(cliToken ? { cliToken } : {}) })

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: redact(err.message) }, err.status)
    if (err instanceof SlotError) return c.json({ error: 'provider_unavailable', message: redact(err.message) }, 503)
    if (err instanceof z.ZodError) return c.json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') }, 400)
    if (err instanceof SyntaxError) return c.json({ error: 'Invalid JSON body' }, 400)
    recordError(err, { source: 'http', scope: 'http' })
    return c.json({ error: 'Internal error' }, 500)
  })

  app.use('*', guardBrowsers)
  // Every body, whatever its Content-Type (c.req.json() ignores it); the routes that stream a file to disk check the free space instead.
  // A streaming cap, not Hono's bodyLimit: that buffers a body with no Content-Length whole, which would undo a route's own earlier cap (meetings chunks stop at 5 MB).
  app.use('/api/*', async (c, next) => {
    // Only registered routes are exempt; a multipart Content-Type on any other route (which reads c.req.json()) is still capped. Nothing is read here: the sign-in check below runs before any route touches the body.
    if (isStreamedUpload(c.req.method, new URL(c.req.url).pathname, c.req.header('content-type'))) return next()
    const len = c.req.header('content-length')
    if (len && !c.req.header('transfer-encoding')) return Number(len) > MAX_API_BODY ? c.json({ error: BODY_TOO_LARGE }, 413) : next()
    const raw = c.req.raw.body
    if (!raw) return next()
    const reader = raw.getReader()
    let size = 0
    const body = new ReadableStream<Uint8Array>({
      async pull(ctl) {
        const { done, value } = await reader.read()
        if (done) return ctl.close()
        size += value.length
        if (size > MAX_API_BODY) { void reader.cancel().catch(() => {}); return ctl.error(new HttpError(413, BODY_TOO_LARGE)) }
        ctl.enqueue(value)
      },
      cancel: (why) => reader.cancel(why),
    })
    c.req.raw = new Request(c.req.raw, { body, duplex: 'half' } as RequestInit)
    return next()
  })
  app.use('*', appCors())

  app.get('/health', health(ctx, cliToken))
  for (const p of ctx.plugins.list()) p.publicRoutes?.(app, ctx) // unauthenticated besides /health; each authenticates itself (pairing code, the /hooks/:id secret)
  app.route('/uc', bridgeRoutes(ctx.bridge, (kind, data) => ctx.audit.log(kind, undefined, data))) // machine-credential auth, not the owner token

  // H6: failures are audited with path only, never the presented token.
  const deny = (c: Context) => {
    ctx.audit.log('auth_failure', undefined, { scope: 'owner', path: new URL(c.req.url).pathname })
    return c.json({ error: 'unauthorized' }, 401)
  }
  const bearer = (c: Context) => c.req.header('authorization')?.replace(/^Bearer /, '')
  const cliRefused = (c: Context) => { ctx.audit.log('scope_denied', undefined, { path: new URL(c.req.url).pathname, scope: 'cli' }); return c.json({ error: 'forbidden', message: 'The tabs command cannot do that. Do it in the app.' }, 403) }
  /** The refusal of a limited token (pairing `scope`) for a route its scope does not open; undefined = go on. */
  const outOfScope = (c: Context, p: Principal) => {
    const path = new URL(c.req.url).pathname
    if (scopeAllows(ctx, p, path, c.req.method)) return undefined
    ctx.audit.log('scope_denied', undefined, { path, scope: p.scope })
    return c.json({ error: 'forbidden', message: 'This token is limited to coding sessions.' }, 403)
  }
  app.use('/api/*', async (c, next) => {
    const p = relayedAsPhone(authenticate(bearer(c), clientKey(c)), c)
    if (!p) return deny(c)
    const no = outOfScope(c, p); if (no) return no
    // an unnormalized path (dot segments, encoded slashes) is refused for the command token: the list judges exactly what the router will route
    if (isCli(p) && (c.req.path !== new URL(c.req.url).pathname || !cliMayCall(c.req.method, new URL(c.req.url).pathname))) { ctx.audit.log('scope_denied', undefined, { path: new URL(c.req.url).pathname, scope: 'cli' }); return c.json({ error: 'forbidden', message: 'The tabs command cannot do that. Do it in the app.' }, 403) }
    pc(c).set('principal', p)
    await actAs(p, next)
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
    const p = relayedAsPhone(authenticate(presented, clientKey(c)), c)
    if (!p) return deny(c)
    const no = outOfScope(c, p); if (no) return no
    if (isCli(p)) return cliRefused(c) // the stream carries every Bot's chat; the command never reads it
    pc(c).set('principal', p)
    await actAs(p, next)
  })

  // ---- SSE ----
  app.get('/events', (c) => {
    const agentId = c.req.query('agentId') || undefined
    const since = Number(c.req.query('since')) || 0
    const wantsDelta = c.req.query(SSE_ENC_PARAM) === SSE_ENC_DELTA // opt-in: older clients and iOS keep getting full entry frames
    const wantsActivity = c.req.query('activity') === '1' // simple chat only; Dev mode shows the real thinking instead
    const presented = pc(c).get('eventsToken')
    const principal = pc(c).get('principal')!
    try { (c.env as { incoming?: { socket?: { setKeepAlive?(on: boolean, ms?: number): void } } } | undefined)?.incoming?.socket?.setKeepAlive?.(true, 30_000) } catch { /* not a node socket */ }
    const res = streamSSE(c, async (stream) => {
      let counted = wantsActivity
      if (counted) ctx.hub.activityViewers++
      let off = () => {}
      let untrack = () => {}
      // Every way out (abort, revoke or expiry break, a throw) runs the same cleanup; the abort hook alone misses a stream that ends by returning.
      const cleanup = () => { off(); untrack(); if (counted) { counted = false; ctx.hub.activityViewers-- } }
      stream.onAbort(cleanup)
      try {
        const send = enqueueSSE((event, data) => stream.writeSSE({ event, data }), { onClose: () => stream.abort() }) // a stalled or over-limit reader is cut loose; it reconnects with ?since=
        const sendEntry = entrySender(send, wantsDelta)
        // Subscribe and replay in one synchronous block so nothing is missed or duplicated.
        off = ctx.hub.subscribe((ch, p) => {
          if ((ch === 'entry' || ch === 'toolinput') && agentId && (p as Entry).agentId !== agentId) return
          if (ch === 'activity' && !wantsActivity) return
          if (ch === 'inbox') return // server-internal now (tells the phone push it is stale); there is no Inbox to sync
          if (ch === 'entry') sendEntry(p as Entry)
          else send(ch, p)
        })
        untrack = trackSession(ctx, pc(c).get('principal'), () => stream.abort()) // revoke ends it now; the heartbeat recheck below is the backstop
        const replay = ctx.tx.replay(since, agentId)
        if (since > 0 && replay.truncated) send(SSE_RESYNC, {}) // rows older than the replay cap were dropped: the client must refetch, not trust `since`
        for (const e of replay.entries) sendEntry(e, true)
        while (!stream.aborted) {
          await stream.sleep(Number(process.env.TABS_SSE_HEARTBEAT_MS) || SSE_HEARTBEAT_MS) // env override is for tests only
          if (stream.aborted || (principal.kind !== 'owner' || (principal.via && principal.via !== CLI_VIA)) && recheckToken(ctx, presented!) === 'gone') break // revoked: the stream ends within one heartbeat; no sliding, a half-open stream must not keep a lost device's token alive
          if (!stream.aborted) await send.after(() => stream.write(`event: ${SSE_PING}\ndata: {}\n\n`))
        }
      } finally {
        cleanup()
      }
    })
    for (const [k, v] of Object.entries(SSE_HEADERS)) res.headers.set(k, v) // after streamSSE, which sets a bare no-cache
    return res
  })

  // ---- agents ----
  app.get('/api/agents', (c) => c.json(ctx.agents.list()))
  app.get('/api/agents/previews', (c) => c.json(ctx.tx.lastTexts()))
  app.get('/api/agents/failed', (c) => c.json(ctx.tx.lastFailed()))
  app.post('/api/agents', async (c) => {
    const raw = await c.req.json()
    if (touchesOwnerFields(raw)) { const no = denyNonOwner(c) ?? denyCli(c); if (no) return no } // creating a Bot with Skip or grants is raising autonomy too
    const input = agentPatch.partial().parse(raw)
    checkAllowTools(ctx, ctx.agents.list().find((x) => x.isMain), input.allowTools, [])
    const a = ctx.agents.create(input)
    ctx.plugins.agentCreated(a, input)
    return c.json(a, 201)
  })
  app.patch('/api/agents/:id', async (c) => {
    const raw = await c.req.json()
    if (touchesOwnerFields(raw, ctx.agents.get(c.req.param('id')))) { const no = denyNonOwner(c) ?? denyCli(c); if (no) return no }
    const patch = agentPatch.partial().parse(raw)
    const cur = ctx.agents.get(c.req.param('id'))
    if (pc(c).get('principal').kind !== 'owner' && patch.proactivity && gateOf(cur?.proactivity)) patch.proactivity.heartbeat.decisionsGate = true // iOS echoes `proactivity` without the field; keep the owner's gate
    checkAllowTools(ctx, cur, patch.allowTools, cur?.allowTools ?? [])
    const had = patch.plugins && cur ? ctx.plugins.idsFor(cur) : []
    const out = ctx.agents.update(c.req.param('id'), patch)
    if (had.length) ctx.agents.switchedOff(out.id, had.filter((p) => !ctx.plugins.idsFor(out).includes(p)))
    // Who flipped Skip/Auto/grants: a paired phone and the Mac look the same in the state, so record the principal (P10).
    for (const k of ['skipPermissions', 'autonomy', 'autoMode', 'planMode', 'allowTools', 'approvalModes'] as const) {
      if (patch[k] !== undefined && JSON.stringify(cur?.[k] ?? null) !== JSON.stringify(out[k] ?? null)) ctx.audit.log('agent_mode_change', out.id, { field: k, from: cur?.[k] ?? null, to: out[k] ?? null, principal: pc(c).get('principal').kind })
    }
    return c.json(ctx.agents.get(out.id) ?? out)
  })
  app.delete('/api/agents/:id', async (c) => {
    const no = denyNonApp(c); if (no) return no // irreversible: wipes the Bot and its data
    const id = c.req.param('id')
    const a = ctx.agents.get(id)
    if (!a) throw new HttpError(404, 'No such agent')
    if (a.isMain) throw new HttpError(400, 'The main Bot cannot be deleted')
    ctx.loop.interrupt(id)
    // Per-chat state (taint latch, loaded tools, request-time clears) of every session the Bot ran, read before the plugins drop its entries.
    for (const sid of new Set([a.currentSessionId, ...(ctx.db.prepare('SELECT DISTINCT session_id s FROM entries WHERE agent_id=?').all(id) as { s: string }[]).map((r) => r.s)])) ctx.loop.forgetChat(id, sid)
    for (const r of ctx.scheduler.list(id)) ctx.scheduler.remove(r.id)
    for (const p of ctx.plugins.list()) {
      try { await p.onAgentDelete?.(ctx, id) } catch (e) { log.error('plugin', `[plugin ${p.id}] onAgentDelete failed: ${errMsg(e)}`) }
    }
    ctx.agents.remove(id)
    return c.json({ ok: true })
  })
  app.get('/api/agents/:id/transcript', (c) => {
    const id = c.req.param('id')
    if (!ctx.agents.get(id) && !ctx.plugins.threadDriver(id)) throw new HttpError(404, 'No such agent')
    const before = c.req.query('before')
    return c.json({ entries: ctx.tx.page(id, before ? Number(before) : undefined, Number(c.req.query('limit')) || 100, c.req.query('sessionId') || undefined) })
  })
  app.get('/api/agents/:id/transcript/find', (c) => {
    const id = c.req.param('id'), sessionId = c.req.query('sessionId')
    if (!ctx.agents.get(id) && !ctx.plugins.threadDriver(id)) throw new HttpError(404, 'No such agent')
    if (!sessionId) throw new HttpError(400, 'sessionId is required')
    return c.json({ matches: ctx.tx.find(id, sessionId, (c.req.query('q') ?? '').slice(0, 200)) })
  })
  app.get('/api/agents/:id/context', async (c) => {
    const a = ctx.agents.get(c.req.param('id'))
    if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    return c.json(await contextReport(ctx, a))
  })
  // Dev mode › Context live preview: the prompt's weight under unsaved settings.
  app.post('/api/agents/:id/context/preview', async (c) => {
    const a = ctx.agents.get(c.req.param('id'))
    if (!a || a.kind !== 'bot') throw new HttpError(404, 'No such Bot')
    return c.json(await contextReport(ctx, a, contextOverride.parse(await c.req.json())))
  })

  // ---- runs ----
  app.post('/api/sendPrompt', async (c) => {
    const { viewing: rawViewing, ...rest } = sendPrompt.parse(await c.req.json())
    const body = { ...rest, ...(rawViewing ? { viewing: viewingOf(ctx, rawViewing) } : {}) }
    if (ctx.settings.get().halted) throw new HttpError(409, HALTED_MESSAGE) // H7
    // Which computer the owner is typing on: a paired device's own id, or (owner token used directly on this machine) the server's own computer. A phone has no computer, so none.
    const p = pc(c).get('principal')
    const clientId = p.kind === 'device' ? p.deviceId : p.via ?? (ownerDirect(c) ? ctx.bridge.machines.list().find((m) => m.home)?.machineId : undefined)
    ctx.bridge.noteClient(body.agentId, clientId)
    if (!isCli(p)) ownerSeen(ctx)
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
        if (!have.some((l) => l.text === line)) await store.note(bot, line, { scope: 'bot', source: pc(c).get('principal').kind === 'owner' ? 'owner' : 'device' })
      } catch (err) { if (!(err instanceof SlotError)) log.error('feedback', '[feedback] memory skipped', { extra: errMsg(err) }) }
    }
    return c.json({ entry: updated })
  })
  app.post('/api/interrupt', async (c) => {
    const { agentId, messageId, sessionId, pending } = z.object({ agentId: z.string(), messageId: z.string().optional(), sessionId: z.string().optional(), pending: z.array(z.string()).max(50).optional() }).parse(await c.req.json())
    return c.json({ hadActiveRun: ctx.loop.interrupt(agentId, messageId, sessionId, pending) })
  })
  app.post('/api/sendNow', async (c) => {
    const { agentId, sessionId } = z.object({ agentId: z.string(), sessionId: z.string().optional() }).parse(await c.req.json())
    return c.json({ sent: ctx.loop.sendNow(agentId, sessionId) })
  })
  app.post('/api/queued/:messageId', async (c) => {
    const { agentId, action } = z.object({ agentId: z.string(), action: z.enum(['now', 'cancel', 'edit', 'remove']) }).parse(await c.req.json())
    const id = c.req.param('messageId')
    const text = ctx.tx.get(id)?.body
    if (!(await ctx.loop.queued(agentId, id, action))) {
      const now = ctx.tx.get(id), unsent = now?.body.kind === 'user_message' && !!now.body.unsent
      // Nothing holds it any more (a turn read it, or it is Not sent): Send now has nothing to do and sends nothing twice, and the bubble already says which. Don't send is only refused when the Bot has read it.
      if (now?.agentId === agentId && (action === 'now' || (action === 'cancel' && unsent))) return c.json({ ok: true, waiting: false })
      throw new HttpError(409, (action === 'edit' || action === 'remove') && !unsent ? 'Already sent: the Bot has read that message' : 'That message is no longer waiting')
    }
    return c.json({ ok: true, ...(action === 'edit' && text?.kind === 'user_message' ? { text: text.text } : {}) })
  })
  // A coding-scoped token (pairing scope `code`) reaches only the Claude Code cards: not other Bots' approvals, and not the bulk or rule routes.
  const codeOnly = (c: { get(k: string): unknown }) => isCodeScope((c.get('principal') as Principal | undefined)?.scope)
  app.get('/api/approvals', (c) => c.json(ctx.approvals.pending().filter((a) => !codeOnly(c) || a.toolName.startsWith('claude_code.'))))
  app.post('/api/approvals/deny-all', (c) => {
    if (codeOnly(c)) return c.json({ error: 'forbidden', message: 'This token is limited to coding sessions.' }, 403)
    return c.json({ denied: ctx.approvals.denyAll('Cleared by the owner') })
  })
  const HASH = z.string().regex(/^[0-9a-f]{64}$/)
  app.post('/api/approvals/:id/rule', async (c) => {
    const no = denyNonOwner(c) ?? (isCli(pc(c).get('principal')) ? c.json({ error: 'The tabs command cannot do that. Do it in the app.' }, 403) : undefined); if (no) return no // writes autoReview
    if (codeOnly(c)) return c.json({ error: 'forbidden', message: 'This token is limited to coding sessions.' }, 403)
    return c.json(ctx.approvals.makeRule(c.req.param('id'), z.object({ actionHash: HASH }).parse(await c.req.json()).actionHash))
  })
  app.post('/api/approvals/:id/resolve', async (c) => {
    if (codeOnly(c) && !ctx.approvals.pending().some((a) => a.approvalId === c.req.param('id') && a.toolName.startsWith('claude_code.'))) throw new HttpError(404, 'No pending approval with that id')
    const { resolution, actionHash, proof, edits } = z.object({ actionHash: HASH, resolution: z.enum(['allow-once', 'deny', 'always', 'always-chat']), proof: z.string().max(200).optional(), edits: z.record(z.unknown()).optional() }).parse(await c.req.json())
    if (!(await ctx.approvals.resolve(c.req.param('id'), resolution, proof, edits, actionHash, appOwner(pc(c).get('principal')) ? 'owner' : 'device'))) throw new HttpError(404, 'No pending approval with that id')
    return c.json({ ok: true })
  })

  app.get('/api/agents/:id/chat-rules', (c) => c.json(ctx.approvals.chatRulesFor(c.req.param('id'))))
  app.delete('/api/agents/:id/chat-rules/:ruleId', (c) => {
    if (!ctx.approvals.revokeChatRule(c.req.param('id'), c.req.param('ruleId'))) throw new HttpError(404, 'No such rule')
    return c.json({ ok: true })
  })

  // ---- plugins (P3) ----
  app.get('/api/plugins', (c) => {
    const id = c.req.query('agentId')
    const agent = id ? ctx.agents.get(id) : ctx.agents.list().find((a) => a.isMain)
    if (id && !agent) throw new HttpError(404, 'No such agent')
    return c.json(ctx.plugins.catalog(agent))
  })

  appRoutes(app, ctx)
  slotRoutes(app, ctx)

  // ---- settings ----
  app.get('/api/settings', (c) => c.json(ctx.settings.get()))
  // Which settings an organization's MDM profile fixes (macOS managed preferences): the app shows them read-only with a notice. Keys only, never values.
  app.get('/api/settings/managed', (c) => { const m = ctx.settings.managed; const keys = Object.keys(m.values); return c.json({ managed: keys.length > 0 || !!m.organization, keys, ...(m.organization ? { organization: m.organization } : {}) }) })
  app.put('/api/settings', async (c) => {
    const before = ctx.settings.get() as unknown as Record<string, unknown>
    // Clients PUT the whole Settings back; engines change only through /api/capabilities (validated against readiness and platform).
    const raw = (await c.req.json()) as unknown
    // E22: a device may PUT the page back, but not change the trust fields (compared to stored: clients send whole Settings).
    if (!appOwner(pc(c).get('principal')) && raw && typeof raw === 'object') {
      const j = JSON.stringify
      const r = raw as Record<string, unknown> & { assistant?: Record<string, unknown> }
      const b = before as Record<string, unknown> & { assistant?: Record<string, unknown> }
      const top = OWNER_SETTINGS_KEYS.some((k) => r[k] !== undefined && j(r[k]) !== j(b[k]))
      const rl = r.loop as Record<string, unknown> | undefined, bl = (b.loop ?? {}) as Record<string, unknown>
      const loop = !!rl && typeof rl === 'object' && OWNER_LOOP_KEYS.some((k) => rl[k] !== undefined && j(rl[k]) !== j(bl[k])) // the prompt, and the round and subagent limits
      if (top || loop || loosens(r, b, ctx.plugins.list()) || (r.assistant && OWNER_ASSISTANT_KEYS.some((k) => r.assistant![k] !== undefined && j(r.assistant![k]) !== j(b.assistant?.[k])))) return c.json({ error: 'Only the home device can do that' }, 403)
    }
    const next = ctx.settings.put(raw && typeof raw === 'object' ? Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'capabilities')) : raw, appOwner(pc(c).get('principal')) ? 'owner' : 'device')
    const changes: Record<string, { from: unknown; to: unknown }> = {}
    for (const [k, to] of Object.entries(next)) if (JSON.stringify(before[k]) !== JSON.stringify(to)) changes[k] = { from: before[k], to }
    if (Object.keys(changes).length) ctx.audit.log('settings_change', undefined, { changes })
    return c.json(next)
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
      const p = relayedAsPhone(authenticate(bearer(c), clientKey(c)), c)
      if (!p) return deny(c)
      const no = outOfScope(c, p); if (no) return no // for the ones outside /api
      if (isCli(p) && !path.startsWith('/api/')) return cliRefused(c) // plugin routes outside /api are not on the command's list: fail closed
      pc(c).set('principal', p)
      await actAs(p, next)
    })
  }
  app.route('/', sub)

  return app
}
