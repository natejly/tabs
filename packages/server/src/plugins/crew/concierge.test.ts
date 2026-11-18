import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { buildSnapshot, buildSystem } from '../../snapshot.js'
import { makeCtx, waitFor } from '../../testutil.js'
import { Cast } from './testcast.js'
import { createCrew } from './store.js'

function setup() {
  const cast = new Cast()
  const { ctx, cleanup } = makeCtx(cast)
  const main = ctx.agents.ensureMain()
  const budget = ctx.agents.create({ name: 'Budget', instructions: 'Tracks spending and invoices.\nMore detail.', plugins: ['core', 'files', 'computer'] })
  const mail = ctx.agents.create({ name: 'Mail', instructions: 'Triages email.' })
  const sys = async (): Promise<string> => (await buildSystem(ctx, ctx.agents.get(main.id)!, buildSnapshot(ctx, ctx.agents.get(main.id)!))).map((b) => b.text).join('\n')
  const log = (id: string): Entry[] => ctx.tx.page(id)
  return { cast, ctx, cleanup, main, budget, mail, sys, log }
}
const run = (fn: (s: ReturnType<typeof setup>) => Promise<void>) => async () => { const s = setup(); try { await fn(s); for (const a of s.ctx.agents.list()) await s.ctx.loop.idle(a.id) } finally { s.cleanup() } }

test('concierge: the main Bot gets a directory of role lines and capabilities; others do not; Off removes it', run(async (s) => {
  const text = (await s.sys())
  assert.match(text, /front door of Boathouse/)
  assert.match(text, new RegExp(`- Budget \\[${s.budget.id}\\]: Tracks spending and invoices\\. · Bot computers \\(containers\\)`))
  assert.match(text, /- Mail \[[^\]]+\]: Triages email\./)
  assert.match(text, /replyTo: "chat"/)
  assert.doesNotMatch((await buildSystem(s.ctx, s.budget, buildSnapshot(s.ctx, s.budget))).map((b) => b.text).join('\n'), /front door/)
  s.ctx.settings.put({ crew: { concierge: 'off' } }, 'owner')
  assert.doesNotMatch((await s.sys()), /front door/)
  s.ctx.settings.put({ crew: { concierge: 'suggest' } }, 'owner')
  assert.match((await s.sys()), /offer to route it/)
  createCrew(s.ctx, { name: 'Money', memberIds: [s.budget.id] })
  s.ctx.settings.put({ crew: { concierge: 'auto' } }, 'owner')
  assert.match((await s.sys()), /- Crew Money \[[^\]]+\]: Budget/)
}))

test('concierge: routing with replyTo chat shows the reply as the routed Bot\'s own bubble in the main chat, without waking the main Bot', run(async (s) => {
  s.cast
    .say(s.main.id, { tool: { name: 'message_bot', input: { to: 'Budget', text: 'How much did I spend on groceries?', replyTo: 'chat' } } }, { text: 'Routed to Budget.' })
    .say(s.budget.id, { text: 'You spent 312 on groceries.' })
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'c1', text: 'how much did I spend on groceries?' })
  await waitFor(() => s.log(s.main.id).some((e) => e.body.kind === 'assistant_text' && e.authorAgentId === s.budget.id))
  await s.ctx.loop.idle(s.main.id)
  const bubbles = s.log(s.main.id).flatMap((e) => (e.body.kind === 'assistant_text' ? [[e.authorAgentId ?? 'main', e.body.text]] : []))
  assert.deepEqual(bubbles.sort(), [['main', 'Routed to Budget.'], [s.budget.id, 'You spent 312 on groceries.']].sort())
  assert.equal(s.cast.calls.filter((r) => r.agentId === s.main.id).length, 2) // the routing turn only: Budget's reply did not wake it
  // the main Bot learns what was said, at its next turn
  s.cast.say(s.main.id, { text: 'Anything else?' })
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'c2', text: 'thanks' })
  await s.ctx.loop.idle(s.main.id)
  assert.match(JSON.stringify(s.cast.calls.filter((r) => r.agentId === s.main.id).at(-1)!.messages), /Budget answered your message in this chat: You spent 312/)
}))

test('concierge Suggest only: a route becomes an approval card, and declining stops it', run(async (s) => {
  s.ctx.settings.put({ crew: { concierge: 'suggest' } }, 'owner')
  s.cast.say(s.main.id, { tool: { name: 'message_bot', input: { to: 'Budget', text: 'groceries total?', replyTo: 'chat' } } }, { text: 'I will do it myself.' })
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 's1', text: 'groceries?' })
  await waitFor(() => s.log(s.main.id).some((e) => e.body.kind === 'approval'))
  const ap = s.log(s.main.id).find((e) => e.body.kind === 'approval')!.body
  assert.equal(ap.kind === 'approval' && ap.title, 'Ask Budget?')
  assert.equal(s.log(s.budget.id).length, 0) // nothing was sent yet
  s.ctx.approvals.denyAll('no')
  await s.ctx.loop.idle(s.main.id)
  assert.equal(s.log(s.budget.id).length, 0)
  assert.ok(s.log(s.main.id).some((e) => e.body.kind === 'assistant_text' && e.body.text === 'I will do it myself.'))
}))

test('concierge: another Bot is never gated by the setting', run(async (s) => {
  s.ctx.settings.put({ crew: { concierge: 'suggest' } }, 'owner')
  s.cast.say(s.mail.id, { tool: { name: 'message_bot', input: { to: 'Budget', text: 'FYI invoice arrived' } } }, { text: 'sent' }).say(s.budget.id, { text: 'thanks' })
  await s.ctx.loop.sendPrompt({ agentId: s.mail.id, messageId: 'm1', text: 'tell budget' })
  await s.ctx.loop.idle(s.mail.id)
  await s.ctx.loop.idle(s.budget.id)
  assert.equal(s.log(s.mail.id).some((e) => e.body.kind === 'approval'), false)
  assert.ok(s.log(s.budget.id).some((e) => e.body.kind === 'user_message' && e.body.from?.name === 'Mail'))
}))

test('concierge Off: the main Bot\'s own routing (message_bot and ask_bot) is refused unless the owner asks for that Bot; other Bots are unaffected', run(async (s) => {
  s.ctx.settings.put({ crew: { concierge: 'off' } }, 'owner')
  const out = (id: string, name: string) => (s.log(id).find((e) => e.body.kind === 'tool_call' && e.body.name === name)?.body as { output?: string } | undefined)?.output ?? ''
  s.cast
    .say(s.main.id, { tool: { name: 'message_bot', input: { to: 'Budget', text: 'groceries?', replyTo: 'chat' } } }, { tool: { name: 'ask_bot', input: { bot: 'Budget', question: 'groceries?' } } }, { text: 'Doing it myself.' })
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'o1', text: 'how much on groceries?' })
  await s.ctx.loop.idle(s.main.id)
  assert.match(out(s.main.id, 'message_bot'), /Concierge routing is off/)
  assert.match(out(s.main.id, 'ask_bot'), /Concierge routing is off/)
  assert.equal(s.log(s.budget.id).length, 0)
  // the owner naming the Bot is an explicit request
  s.cast.say(s.main.id, { tool: { name: 'message_bot', input: { to: 'Budget', text: 'groceries?', replyTo: 'chat' } } }, { text: 'Asked.' }).say(s.budget.id, { text: '312.' })
  await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'o2', text: 'ask Budget how much on groceries' })
  await s.ctx.loop.idle(s.main.id)
  await waitFor(() => s.log(s.budget.id).some((e) => e.body.kind === 'assistant_text'))
  assert.ok(s.log(s.budget.id).some((e) => e.body.kind === 'user_message' && e.body.from))
  // another Bot's messaging is untouched
  s.cast.say(s.mail.id, { tool: { name: 'message_bot', input: { to: 'Budget', text: 'FYI' } } }, { text: 'sent' }).say(s.budget.id, { text: 'thanks' })
  await s.ctx.loop.sendPrompt({ agentId: s.mail.id, messageId: 'o3', text: 'tell budget' })
  await s.ctx.loop.idle(s.mail.id)
  assert.match(out(s.mail.id, 'message_bot'), /Delivered/)
}))
