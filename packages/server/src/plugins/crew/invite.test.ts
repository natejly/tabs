import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { makeCtx, waitFor } from '../../testutil.js'
import { startFresh } from '../botthreads/threads.js'
import { Cast } from './testcast.js'

function setup() {
  const cast = new Cast()
  Object.assign(cast, { runsUnattended: (m: string, src: string) => !(/haiku/.test(m) && src !== 'user') })
  const { ctx, cleanup } = makeCtx(cast)
  const [a, b, c, d] = ['Ann', 'Ben', 'Cy', 'Di'].map((name) => ctx.agents.create({ name, instructions: `${name} things` }))
  const log = (id: string): Entry[] => ctx.tx.page(id)
  const texts = (id: string) => log(id).flatMap((e) => (e.body.kind === 'assistant_text' ? [`${ctx.agents.get(e.authorAgentId ?? id)!.name}: ${e.body.text}`] : []))
  const owner = (text: string, id: string, mentions?: { type: 'mention'; id: string; name: string }[]) => ctx.loop.sendPrompt({ agentId: a!.id, messageId: id, text, ...(mentions ? { mentions } : {}) })
  const settle = async () => { for (let i = 0; i < 4; i++) { await ctx.loop.idle(a!.id); await new Promise((r) => setTimeout(r, 30)) } }
  return { cast, ctx, cleanup, a: a!, b: b!, c: c!, d: d!, log, texts, owner, settle }
}
const run = (fn: (s: ReturnType<typeof setup>) => Promise<void>) => async () => { const s = setup(); try { await fn(s) } finally { await s.settle(); s.cleanup() } }

test('@ in a 1:1 chat: the tagged Bot chimes in once, with its own author, and Ann hears about it on her next turn', run(async (s) => {
  s.cast.say(s.a.id, { text: 'Let me check the budget.' }, { text: 'Thanks Ben, noted.' }).say(s.b.id, { text: 'Budget is 500 total.' })
  await s.owner('how much can we spend? @Ben', 'i1', [{ type: 'mention', id: s.b.id, name: 'Ben' }])
  await waitFor(() => s.texts(s.a.id).length >= 2)
  assert.deepEqual(s.texts(s.a.id), ['Ann: Let me check the budget.', 'Ben: Budget is 500 total.'])
  assert.match(JSON.stringify(s.cast.calls.find((r) => r.agentId === s.b.id)!.messages), /Owner\]: how much can we spend/)
  // Ben does not stay: the next owner message goes to Ann alone
  await s.owner('thanks', 'i2')
  await s.settle()
  assert.equal(s.cast.calls.filter((r) => r.agentId === s.b.id).length, 1)
  // and Ann was told what Ben said
  assert.match(JSON.stringify(s.cast.calls.filter((r) => r.agentId === s.a.id).at(-1)!.messages), /Ben joined the chat and said: Budget is 500 total\./)
}))

test('a Bot-written @Name invites that Bot, but only one invite per owner message, and invited replies invite nobody', run(async (s) => {
  s.cast.say(s.a.id, { text: 'Cy knows more, and so does Di: @Cy @Di' }).say(s.c.id, { text: 'Cy here; asking @Di too' }).say(s.d.id, { text: 'Di here' })
  await s.owner('plan the trip', 'j1')
  await s.settle()
  await waitFor(() => s.texts(s.a.id).length >= 2)
  assert.deepEqual(s.texts(s.a.id), ['Ann: Cy knows more, and so does Di: @Cy @Di', 'Cy: Cy here; asking @Di too'])
  assert.equal(s.cast.calls.filter((r) => r.agentId === s.d.id).length, 0)
}))

test('an owner @ and a Bot-written @ of the same Bot invite it once; NO_REPLY posts nothing', run(async (s) => {
  s.cast.say(s.a.id, { text: 'Asking @Ben as well' }).say(s.b.id, { text: 'NO_REPLY' })
  await s.owner('@Ben what do you think?', 'k1', [{ type: 'mention', id: s.b.id, name: 'Ben' }])
  await s.settle()
  assert.equal(s.cast.calls.filter((r) => r.agentId === s.b.id).length, 1)
  assert.deepEqual(s.texts(s.a.id), ['Ann: Asking @Ben as well'])
}))

test('a routine or a Bot-to-Bot message that contains @Name invites nobody', run(async (s) => {
  s.cast.say(s.a.id, { text: 'ping @Ben' })
  await s.ctx.loop.sendPrompt({ agentId: s.a.id, messageId: 'z1', text: 'weekly digest', initiator: 'task', why: 'test' })
  await s.settle()
  assert.equal(s.cast.calls.filter((r) => r.agentId === s.b.id).length, 0)
}))

test('a Bot-tagged guest whose model refuses background turns is not woken: a notice in the host chat, no model call; the owner tag still works', run(async (s) => {
  s.ctx.agents.update(s.b.id, { model: 'claude-haiku-5-5' })
  s.cast.say(s.a.id, { text: 'Asking @Ben as well' }).say(s.b.id, { text: 'Owner-invited answer.' })
  await s.owner('hello', 'b1')
  await s.settle()
  assert.equal(s.cast.calls.filter((r) => r.agentId === s.b.id).length, 0)
  const notices = s.log(s.a.id).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : []))
  assert.deepEqual(notices, ["Ben wasn't brought in: its model only runs chats the owner starts."])
  // the owner's own tag is a chat the owner started
  s.cast.say(s.a.id, { text: 'ok' })
  await s.owner('and you @Ben', 'b2', [{ type: 'mention', id: s.b.id, name: 'Ben' }])
  await waitFor(() => s.cast.calls.filter((r) => r.agentId === s.b.id).length === 1)
  await s.settle()
}))

test('after Start fresh the invited Bot is shown only lines from below the divider, never the old topic', run(async (s) => {
  s.cast.say(s.a.id, { text: 'About ZEBRAFACT: stripes.' }, { text: 'Noted, new topic.' }).say(s.b.id, { text: 'Ben here.' })
  await s.owner('tell me ZEBRAFACT', 'f1')
  await s.settle()
  startFresh(s.ctx, s.a.id)
  await s.owner('new topic: budget? @Ben', 'f2', [{ type: 'mention', id: s.b.id, name: 'Ben' }])
  await waitFor(() => s.cast.calls.some((r) => r.agentId === s.b.id))
  const seen = JSON.stringify(s.cast.calls.find((r) => r.agentId === s.b.id)!.messages)
  assert.match(seen, /new topic: budget\?/)
  assert.doesNotMatch(seen, /ZEBRAFACT|stripes/)
}))
