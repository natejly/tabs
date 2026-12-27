import { SETTINGS_PATHS } from '@boathouse/protocol'
import { z } from 'zod'
import type { SseChannelMap } from '@boathouse/protocol'
import { stripNoReply } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { S, str, type ToolDef } from '../../tools/types.js'
import { denyNonOwner } from '../../auth.js'
import { HttpError } from '../../util.js'
import type { PluginManifest } from '../types.js'
import { clear, config, configs, DEFAULT_SERVER, flushHeld, mask, push, saveConfig } from './push.js'
import { heldPushes, quietHours, quietStore } from './quiet.js'
import { open } from '../../secrets.js'

const GUIDE = `Phone notifications: notify {title?, message, urgent?} sends a push to the owner's phone. Send a headline only ("Mom emailed"), never private details: the topic is not end-to-end encrypted. Use it sparingly; routine_report {notify: true} is the usual way for a routine to buzz the phone.`

const notifyTool: ToolDef = {
  name: 'notify',
  description: "Push a short notification to the owner's phone. Send a headline, not private details (\"Mom emailed\", not the email text). Interrupting the owner has a cost: not for routine progress or an answer they are waiting on in chat; send when they have likely walked away and something needs them, or when they asked to be told.",
  properties: { title: S('Short title (80 chars max)'), message: S('The headline (500 chars max)'), urgent: { type: 'boolean', description: 'High priority' } },
  required: ['message'],
  gateWhenTainted: true, // an injected page must not buzz the phone; not a send (it is his own phone)
  summary: (i) => `Notify phone: ${String(i.message ?? '').slice(0, 80)}`,
  async run(i, c) {
    const title = typeof i.title === 'string' ? i.title.slice(0, 80) : undefined
    const res = await push(c.ctx, c.t.agent.id, { title, message: str(i.message, 'message').slice(0, 500), urgent: i.urgent === true, evenQuiet: c.turn?.source === 'user' || c.turn?.source === 'task' }) // the owner asked, or is waiting on what they started; a routine or a heartbeat decided by itself
    if (res === 'sent') return 'Sent'
    if (res === 'held') return 'Held: it is quiet hours, so the owner gets it in a summary when they end.'
    throw new Error(res === 'limited' ? 'Notification limit reached for this hour' : res === 'off' ? `Notifications are switched off in ${SETTINGS_PATHS.phoneAlerts}` : res === 'unconfigured' ? 'Phone notifications are not set up' : 'The phone push failed')
  },
}

const view = (ctx: Parameters<NonNullable<PluginManifest['routes']>>[1]) => {
  const c = config(ctx)
  return c ? { configured: true, provider: c.provider, server: c.server, topic: mask(open(ctx.cfg.dataRoot, c.topicSealed)) } : { configured: false, provider: 'ntfy', server: DEFAULT_SERVER }
}

const ringFor = (ctx: Ctx, agentId: string): void => {
  const a = ctx.agents.get(agentId)
  if (a && !a.hidden) void push(ctx, agentId, { title: a.name, message: 'New message', click: `boathouse://chat/${agentId}` }).catch(() => {})
}

const notify: PluginManifest = {
  id: 'notify',
  name: 'Phone notifications',
  icon: 'bell',
  version: '1.0.0',
  description: 'Push alerts to your phone with ntfy',
  tools: [notifyTool],
  hot: [],
  outbound: [], // a push to the owner's own phone is not sending as him
  defaultEnabled: true,
  collections: ['notify_config', 'notify_held', 'notify_quiet'],
  guide: GUIDE,
  status: (ctx) => (config(ctx) ? { state: 'ready' } : { state: 'needs_connection', hint: `Pair your phone with ntfy in ${SETTINGS_PATHS.phoneAlerts}.` }),
  // A Bot that speaks unprompted (a wake reply to a background result or notice, a heartbeat) buzzes the phone with a fixed line, never its text. Routines push for themselves.
  turnDone: (ctx, e) => { if (e.source === 'task' && stripNoReply(e.text).trim()) ringFor(ctx, e.agentId) },
  halt: () => 0, // start() only clears already-sent pushes; nothing in flight acts for the owner
  // Generic signal: once a notice is retracted or an approval decided anywhere (expiry, routine done), its phone push goes too.
  start: (ctx) => {
    const tick = setInterval(() => void flushHeld(ctx).catch(() => {}), 60_000)
    tick.unref()
    const off = ctx.hub.subscribe((ch, p) => {
      if (ch === 'entry') { // a heartbeat's message is written straight to the chat, with no turn end to hook
        const b = (p as SseChannelMap['entry']).body
        if (b.kind === 'assistant_text' && !b.streaming && !b.held && b.proactive?.source === 'heartbeat') ringFor(ctx, (p as SseChannelMap['entry']).agentId)
        return
      }
      if (ch !== 'inbox') return
      const e = p as SseChannelMap['inbox']
      void clear(ctx, e.id)
    })
    return () => { clearInterval(tick); off() }
  },
  purge: (ctx) => { configs(ctx).del('main'); quietStore(ctx).del('main'); for (const h of heldPushes(ctx).list()) heldPushes(ctx).del(h.id) },
  routes: (app, ctx) => {
    app.get('/api/apps/notify', (c) => c.json(view(ctx)))
    app.get('/api/apps/notify/quiet', (c) => c.json(quietHours(ctx)))
    app.put('/api/apps/notify/quiet', async (c) => {
      const no = denyNonOwner(c); if (no) return no
      const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      const b = z.object({ on: z.boolean(), start: hhmm, end: hhmm, days: z.array(z.number().int().min(0).max(6)).max(7) }).safeParse(await c.req.json().catch(() => null))
      if (!b.success) throw new HttpError(400, 'Quiet hours need a start and end time')
      quietStore(ctx).put({ id: 'main', ...b.data })
      void flushHeld(ctx).catch(() => {}) // switched off or shortened: what was held goes now
      return c.json(b.data)
    })
    app.put('/api/apps/notify', async (c) => {
      const no = denyNonOwner(c); if (no) return no // the ntfy topic is the push credential: a paired device must not swap it
      const b = z.object({ topic: z.string().optional(), server: z.string().optional() }).parse(await c.req.json().catch(() => ({})))
      const fresh = !config(ctx) && b.topic === undefined
      const saved = saveConfig(ctx, b)
      // The plain topic is returned once, when it was just generated, so it can be typed into the phone app.
      return c.json({ ...view(ctx), ...(fresh ? { generatedTopic: saved.topic, link: `ntfy://${new URL(saved.server).host}/${saved.topic}` } : {}) })
    })
    app.delete('/api/apps/notify', (c) => denyNonOwner(c) ?? (configs(ctx).del('main'), ctx.audit.log('notify_removed', undefined, {}), c.json({ ok: true })))
    app.post('/api/apps/notify/test', async (c) => {
      if (!config(ctx)) throw new HttpError(400, 'Set up the phone first')
      const res = await push(ctx, 'owner', { title: 'Tabs', message: 'Test notification. It works!', evenQuiet: true })
      return c.json({ ok: res === 'sent', result: res })
    })
  },
}
export default notify
