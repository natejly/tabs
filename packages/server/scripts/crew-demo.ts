// Screenshot demo server: seeds a Crews story into BOATHOUSE_DATA_ROOT and serves it on PORT with a scripted model (no API key, no network).
// Usage: BOATHOUSE_DATA_ROOT=/tmp/x PORT=47123 pnpm exec tsx scripts/crew-demo.ts   (prints "ready"; Ctrl-C to stop)
import fs from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import type { BotExchange } from '@boathouse/protocol'
import { ensureToken, loadConfig } from '../src/config.js'
import { createCtx, recover } from '../src/ctx.js'
import { Coll } from '../src/db.js'
import { createApp } from '../src/http.js'
import { saveExchange } from '../src/plugins/agents/exchange.js'
import { createCrew, writeLayout, state } from '../src/plugins/crew/store.js'
import { Cast } from '../src/plugins/crew/testcast.js'

const root = process.env.BOATHOUSE_DATA_ROOT
if (!root) throw new Error('set BOATHOUSE_DATA_ROOT')
const port = Number(process.env.PORT ?? 0)
if (port < 47000 || port > 48999) throw new Error('PORT must be 47000-48999')
fs.mkdirSync(root, { recursive: true, mode: 0o700 })

const cast = new Cast()
const cfg = loadConfig({ ...process.env, PORT: String(port) }, root)
const ctx = createCtx({ claude: cast, cfg })
await recover(ctx)

if (ctx.agents.list().length <= 1) {
  const DAY = 86_400_000
  const raw = new Coll<any>(ctx.db, 'agents')
  const age = (id: string, days: number, extra: object = {}) => raw.put({ ...ctx.agents.get(id)!, lastActiveAt: Date.now() - days * DAY, createdAt: Date.now() - (days + 5) * DAY, ...extra })
  const bot = (name: string, emoji: string, color: string, instructions: string, plugins?: string[]) => ctx.agents.create({ name, emoji, color, instructions, ...(plugins ? { plugins } : {}) })
  const main = ctx.agents.ensureMain()
  const planner = bot('Planner', '📋', '#7c8cf8', 'Plans trips and projects, splits work into steps.')
  const budget = bot('Budget', '💰', '#34b36b', 'Tracks spending, invoices and budgets.', ['core', 'agents', 'files', 'google'])
  const mail = bot('Mail', '✉️', '#e2954a', 'Triages the inbox and files invoices.', ['core', 'agents', 'google'])
  const atlas = bot('Atlas', '🧭', '#4ea8de', 'Finds flights, hotels and routes.', ['core', 'agents', 'web'])
  const scout = bot('Scout', '🔭', '#b86ee0', 'Researches anything on the web.', ['core', 'agents', 'web'])
  const quill = bot('Quill', '🪶', '#d9608c', 'Writes and edits documents.', ['core', 'agents', 'docs'])
  const mira = bot('Mira', '🌿', '#5bb7a3', 'Keeps the calendar and reminders.')
  const dax = bot('Dax', '🛠️', '#8d99ae', 'Fixes code and runs scripts.', ['core', 'agents', 'code'])
  const pip = bot('Pip', '🐣', '#f2c14e', 'Quick answers and small chores.')
  const old = bot('Hobbes', '🐯', '#c07f50', 'Old side project helper.')
  const legacy = bot('Legacy', '📦', '#999999', 'Retired importer.')
  age(old.id, 41)
  age(legacy.id, 90, { archived: true })
  age(mira.id, 12)
  age(dax.id, 5)

  const trip = createCrew(ctx, { name: 'Trip', color: 'green', memberIds: [planner.id, budget.id, atlas.id], instructions: 'Lisbon weekend, 3 people, budget 800 EUR all in. Friday evening out, Sunday night back.' })
  createCrew(ctx, { name: 'Work', color: 'violet', memberIds: [mail.id, quill.id, scout.id, mira.id, dax.id], instructions: 'Quarterly planning. Keep replies short.' })
  const lay = state(ctx).layout
  writeLayout(ctx, { ...lay, pins: [pip.id] })

  // ---- the Trip thread, mid-conversation ----
  const sid = trip.threadSessionId
  const chip = (b: { id: string; name: string }) => ({ type: 'mention' as const, id: b.id, name: b.name })
  ctx.tx.add(trip.id, sid, { kind: 'user_message', initiator: 'user', text: 'Plan the Lisbon weekend. @Budget keep it under 800 and @Planner you lead.', mentions: [chip(budget), chip(planner)] })
  ctx.tx.add(trip.id, sid, { kind: 'assistant_text', streaming: false, text: 'On it. Friday evening out, Sunday night back. @Atlas can you check flights from Friday after 18:00?' }, planner.id)
  const t = Date.now()
  ctx.tx.add(trip.id, sid, { kind: 'tool_call', toolUseId: 'w1', name: 'web_search', input: { query: 'flights to Lisbon Friday evening' }, status: 'done', output: '12 results', startedAt: t, endedAt: t + 900 }, atlas.id)
  ctx.tx.add(trip.id, sid, { kind: 'assistant_text', streaming: false, text: 'Two options: TAP 18:40 at 142, Ryanair 19:10 at 96. @Budget the cheaper one saves 46 per person.' }, atlas.id)
  ctx.tx.add(trip.id, sid, { kind: 'assistant_text', streaming: false, text: 'Ryanair fits. Flights come to 288 for three, which leaves 512 for lodging, food and transit. @Planner keep lodging under 330.' }, budget.id)

  // ---- Planner asks Budget (ask_bot), with Budget's side tool call nested ----
  const ps = planner.currentSessionId
  ctx.tx.add(planner.id, ps, { kind: 'user_message', initiator: 'user', text: 'How much room do we have for the hotel?' })
  ctx.tx.add(planner.id, ps, { kind: 'assistant_text', streaming: false, text: 'Let me ask Budget.' })
  const ask = ctx.tx.add(planner.id, ps, { kind: 'tool_call', toolUseId: 'ask1', name: 'ask_bot', input: { bot: 'Budget', question: 'After flights, how much is left for lodging on the Lisbon weekend?' }, status: 'done', output: '512 left after flights; 330 for lodging keeps food at 182.', startedAt: t, endedAt: t + 4000 })
  ctx.tx.add(planner.id, ps, { kind: 'tool_call', toolUseId: 'b1', name: 'file_read', input: { id: 'trip-budget.md' }, status: 'done', output: 'Cap 800, flights 288', startedAt: t + 500, endedAt: t + 900, via: 'ask1' }, budget.id)
  ctx.tx.add(planner.id, ps, { kind: 'assistant_text', streaming: false, text: 'About 330 for the hotel keeps food at 182. I will look for places near the harbour.' })
  saveExchange(ctx, { id: 'ex-ask', kind: 'ask', from: planner.id, to: budget.id, text: 'After flights, how much is left for lodging on the Lisbon weekend?', replyTo: false, hop: 1, status: 'replied', at: t, repliedAt: t + 4000, replyText: '512 left after flights; 330 for lodging keeps food at 182.', fromChat: planner.id, fromEntryId: ask.entryId })

  // ---- Mail messaged Budget (message_bot): the sender card, and the incoming bubble on Budget's side ----
  const ms = mail.currentSessionId
  ctx.tx.add(mail.id, ms, { kind: 'user_message', initiator: 'user', text: 'The hotel invoice from Casa Azul arrived. Hand it to Budget.' })
  const mb = ctx.tx.add(mail.id, ms, { kind: 'tool_call', toolUseId: 'mb1', name: 'message_bot', input: { to: 'Budget', text: 'Invoice from Casa Azul, 312 EUR, due Nov 3. Please file it under Lisbon trip.', replyTo: 'me' }, status: 'done', output: 'Delivered to Budget.', startedAt: t, endedAt: t + 100 })
  ctx.tx.add(mail.id, ms, { kind: 'assistant_text', streaming: false, text: 'Sent it to Budget.' })
  const from = { agentId: mail.id, name: 'Mail', hop: 1, exchangeId: 'ex-msg', replyTo: 'me' as const }
  const bs = budget.currentSessionId
  ctx.tx.add(budget.id, bs, { kind: 'user_message', initiator: 'agent', text: 'Invoice from Casa Azul, 312 EUR, due Nov 3. Please file it under Lisbon trip.', from })
  ctx.tx.add(budget.id, bs, { kind: 'assistant_text', streaming: false, text: 'Filed under Lisbon trip. 312 of the 330 lodging allowance is used.' })
  ctx.tx.add(mail.id, ms, { kind: 'user_message', initiator: 'agent', text: 'Filed under Lisbon trip. 312 of the 330 lodging allowance is used.', from: { agentId: budget.id, name: 'Budget', hop: 2, exchangeId: 'ex-msg' } })
  saveExchange(ctx, { id: 'ex-msg', kind: 'message', from: mail.id, to: budget.id, text: 'Invoice from Casa Azul, 312 EUR, due Nov 3. Please file it under Lisbon trip.', replyTo: true, replyMode: 'me', hop: 1, status: 'replied', at: t, repliedAt: t + 6000, replyText: 'Filed under Lisbon trip. 312 of the 330 lodging allowance is used.', fromChat: mail.id, fromEntryId: mb.entryId } satisfies BotExchange)
  ctx.agents.update(budget.id, { markedUnread: true })

  // ---- the concierge: the main chat routes to Budget and Budget's reply is Budget's own bubble ----
  const mains = main.currentSessionId
  ctx.tx.add(main.id, mains, { kind: 'user_message', initiator: 'user', text: 'How much did I spend on groceries this month?' })
  const route = ctx.tx.add(main.id, mains, { kind: 'tool_call', toolUseId: 'r1', name: 'message_bot', input: { to: 'Budget', text: 'The owner asks: how much did they spend on groceries this month?', replyTo: 'chat' }, status: 'done', output: 'Delivered to Budget.', startedAt: t, endedAt: t + 80 })
  ctx.tx.add(main.id, mains, { kind: 'assistant_text', streaming: false, text: 'Budget keeps your spending, so I asked it.' })
  ctx.tx.add(main.id, mains, { kind: 'assistant_text', streaming: false, text: 'You spent 312.40 on groceries in October, 11% less than September.' }, budget.id)
  saveExchange(ctx, { id: 'ex-route', kind: 'message', from: main.id, to: budget.id, text: 'The owner asks: how much did they spend on groceries this month?', replyTo: true, replyMode: 'chat', hop: 1, status: 'replied', at: t, repliedAt: t + 3000, replyText: 'You spent 312.40 on groceries in October, 11% less than September.', fromChat: main.id, fromEntryId: route.entryId })

  // ---- live scripts for the screenshot run ----
  cast.route = () => []
  let n = 0
  cast.route = () => (++n === 1 ? [{ id: planner.id, confidence: 0.95 }, { id: atlas.id, confidence: 0.9 }] : [])
  cast.say(planner.id, { text: 'Drafting the itinerary: Fri arrive and dinner in Alfama, Sat Belem and the tram, Sun brunch then flight. @Atlas please book the Ryanair flights.', delay: 12_000 })
  cast.say(atlas.id, { text: 'Booking the Ryanair flights now.', delay: 14_000 })
  cast.say(mail.id, { tool: { name: 'message_bot', input: { to: 'Budget', text: 'Also a taxi receipt from Lisbon, 18 EUR. File it too.', replyTo: 'me' } } }, { text: 'Sent the receipt to Budget.' }, { text: 'Budget has it.' })
  cast.say(budget.id, { text: 'Filed the taxi receipt under Lisbon trip.', delay: 12_000 })
  fs.writeFileSync(path.join(root, 'demo-ids.json'), JSON.stringify({ main: main.id, planner: planner.id, budget: budget.id, mail: mail.id, atlas: atlas.id, trip: trip.id }))
}

const token = ensureToken(cfg.dataRoot)
fs.writeFileSync(path.join(root, 'settings.json'), JSON.stringify({ remoteServer: { url: `http://127.0.0.1:${port}`, token }, advancedMode: true }, null, 2), { mode: 0o600 })
serve({ fetch: createApp(ctx, token).fetch, port, hostname: '127.0.0.1' }, () => console.log('ready'))
process.on('SIGTERM', () => { ctx.plugins.stop(); ctx.scheduler.stop(); process.exit(0) })
