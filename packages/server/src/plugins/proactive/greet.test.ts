import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureToken } from '../../config.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { startFresh } from '../botthreads/threads.js'
import { greet, templateGreeting } from './greet.js'

const rig = (reviewer: ConstructorParameters<typeof FakeClaude>[1]) => {
  const claude = new FakeClaude([], reviewer)
  const { ctx, root, cleanup } = makeCtx(claude)
  const token = ensureToken(root)
  const app = createApp(ctx, token)
  const post = async (body: unknown) => {
    const r = await app.fetch(new Request('http://localhost/api/agents', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
    return (await r.json()) as { id: string; currentSessionId: string }
  }
  return { ctx, post, cleanup }
}
const texts = (ctx: ReturnType<typeof rig>['ctx'], id: string) => ctx.tx.since(0, id).filter((e) => e.body.kind === 'assistant_text')

test('a new Bot posts one model-written greeting, with no turn and no owner message', async () => {
  const seen: string[] = []
  const { ctx, post, cleanup } = rig((r) => { seen.push(r.user); return { text: 'Hi, I am Tax Helper. What can I sort out for you?' } })
  try {
    const a = await post({ name: 'Tax Helper', instructions: 'Helps with taxes' })
    await waitFor(() => texts(ctx, a.id).length === 1)
    const e = texts(ctx, a.id)[0]!
    assert.equal((e.body as { text: string }).text, 'Hi, I am Tax Helper. What can I sort out for you?')
    assert.match(seen[0]!, /Tax Helper/)
    assert.match(seen[0]!, /Helps with taxes/)
    assert.equal(ctx.tx.since(0, a.id).filter((x) => x.body.kind === 'user_message').length, 0)
  } finally { cleanup() }
})

test('the template is used when the model fails', async () => {
  const { ctx, post, cleanup } = rig(() => { throw new Error('no model') })
  try {
    const a = await post({ name: 'Scout' })
    await waitFor(() => texts(ctx, a.id).length === 1)
    assert.equal((texts(ctx, a.id)[0]!.body as { text: string }).text, templateGreeting('Scout'))
  } finally { cleanup() }
})

test('the main Bot and hidden Bots are never greeted by the create path', async () => {
  const { ctx, cleanup } = rig(() => ({ text: 'hello' }))
  try {
    const main = ctx.agents.ensureMain()
    const kid = ctx.agents.update(ctx.agents.create({ name: 'Kid' }).id, { hidden: true })
    await greet(ctx, main)
    await greet(ctx, kid)
    assert.equal(texts(ctx, main.id).length, 0)
    assert.equal(texts(ctx, kid.id).length, 0)
  } finally { cleanup() }
})

test('Start fresh (clear) moves the greeting to history and nothing greets again', async () => {
  const { ctx, post, cleanup } = rig(() => ({ text: 'hello there' }))
  try {
    const a = await post({ name: 'Fresh' })
    await waitFor(() => texts(ctx, a.id).length === 1)
    const div = startFresh(ctx, a.id)
    await new Promise((r) => setTimeout(r, 50))
    assert.equal(texts(ctx, a.id).length, 1)
    assert.equal(ctx.tx.since(0, a.id).filter((e) => e.seq > div.seq).length, 0)
  } finally { cleanup() }
})

test('a Bot made by accepting a Bot suggestion is greeted', async () => {
  const { ctx, cleanup } = rig(() => ({ text: 'Hi, I am Chef. What shall we cook?' }))
  try {
    const main = ctx.agents.ensureMain()
    const card = ctx.suggestions.create(
      { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: 'x' },
      { quiet: false, tainted: false, sources: new Set(), source: 'user' },
      { kind: 'agent', name: 'Chef', instructions: 'Plans meals' }, 'meals',
    )
    const id = (await ctx.suggestions.accept(card.id)).result?.agentId as string
    await waitFor(() => texts(ctx, id).length === 1)
    assert.equal((texts(ctx, id)[0]!.body as { text: string }).text, 'Hi, I am Chef. What shall we cook?')
  } finally { cleanup() }
})

/** A first launch (no saved settings) unless `before` seeds existing data; the app boots after, as onboarding decides at boot. */
const fresh = (before?: (ctx: ReturnType<typeof makeCtx>['ctx']) => void) => {
  const { ctx, root, cleanup } = makeCtx(new FakeClaude([], () => ({ text: 'Welcome, I am your main Bot.' })))
  ctx.db.prepare("DELETE FROM settings WHERE key='settings'").run()
  before?.(ctx)
  const token = ensureToken(root)
  const app = createApp(ctx, token)
  const complete = () => app.fetch(new Request('http://localhost/api/onboarding/complete', { method: 'POST', headers: { authorization: `Bearer ${token}` } }))
  return { ctx, complete, cleanup }
}

test('the main Bot greets once when onboarding completes with an empty chat', async () => {
  const { ctx, complete, cleanup } = fresh()
  try {
    const main = ctx.agents.ensureMain()
    await complete()
    await waitFor(() => texts(ctx, main.id).length === 1)
    await complete() // completing again is not a new completion
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(texts(ctx, main.id).length, 1)
  } finally { cleanup() }
})

test('the main Bot is not greeted when its chat already has messages', async () => {
  const { ctx, complete, cleanup } = fresh()
  try {
    const main = ctx.agents.ensureMain()
    ctx.tx.add(main.id, main.currentSessionId, { kind: 'user_message', text: 'hello first' } as never)
    await complete()
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(texts(ctx, main.id).length, 0)
  } finally { cleanup() }
})

test('an install that was already onboarded gets no greeting', async () => {
  const { ctx, complete, cleanup } = fresh((c) => { c.agents.create({ name: 'Second' }) }) // existing data: onboarding settles as done at boot
  try {
    const main = ctx.agents.ensureMain()
    await complete()
    await new Promise((r) => setTimeout(r, 150))
    assert.equal(texts(ctx, main.id).length, 0)
  } finally { cleanup() }
})
