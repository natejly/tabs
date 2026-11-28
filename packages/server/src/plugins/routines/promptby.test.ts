import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { createApp } from '../../http.js'
import { ensureToken } from '../../config.js'
import { FakeBox, FakeClaude, makeCtx } from '../../testutil.js'
import { classify } from '../../automode.js'
import { routineTools } from '../../tools/routines.js'
import type { ToolCtx } from '../../tools/types.js'
import type { Stored } from './triggers.js'

const tool = (n: string) => routineTools.find((t) => t.name === n)!

test('promptBy: owner via the HTTP route, bot via the tools; a tool edit flips it, the owner flips it back, a schedule edit keeps it; no field = bot', async () => {
  const fake = new FakeClaude([], () => ({ verdict: 'allow', reason: 'read_only', confidence: 0.97 }))
  const { ctx, root, cleanup } = makeCtx(fake, new FakeBox())
  const token = ensureToken(root)
  const server = serve({ fetch: createApp(ctx, token).fetch, port: 0, hostname: '127.0.0.1' })
  await new Promise((r) => server.once('listening', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const hit = (method: string, p: string, body: unknown) => fetch(base + p, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<{ id: string }>)
  const by = (id: string) => (ctx.scheduler.get(id) as Stored).promptBy
  try {
    const main = ctx.agents.ensureMain()
    const mk = await hit('POST', '/api/routines', { agentId: main.id, name: 'Owner made', prompt: 'tidy notes', trigger: { kind: 'cron', cron: '0 9 * * *' } })
    assert.equal(by(mk.id), 'owner')
    const c = { ctx, t: { agent: main, tAgentId: main.id, tSessionId: main.currentSessionId, mSessionId: main.currentSessionId }, turn: { tainted: false }, source: 'user', widget: () => undefined, tail() {} } as unknown as ToolCtx
    const out = String(await tool('routine_create').run({ name: 'Bot made', prompt: 'p', trigger: { kind: 'cron', cron: '0 10 * * *' } }, c))
    const botId = /Created routine (\S+)\./.exec(out)![1]!
    assert.equal(by(botId), 'bot')
    // a Bot editing the owner's prompt flips it; a schedule-only edit by the owner keeps the author
    await tool('routine_update').run({ id: mk.id, prompt: 'tidy notes and email them' }, c)
    assert.equal(by(mk.id), 'bot')
    await hit('PATCH', `/api/routines/${mk.id}`, { cron: '0 7 * * *', name: 'Renamed' })
    assert.equal(by(mk.id), 'bot') // schedule/name by the owner does not claim the prompt
    await hit('PATCH', `/api/routines/${mk.id}`, { prompt: 'tidy notes only' })
    assert.equal(by(mk.id), 'owner')
    await hit('PATCH', `/api/routines/${mk.id}`, { cron: '0 6 * * *' })
    await tool('routine_update').run({ id: mk.id, paused: true }, c)
    assert.equal(by(mk.id), 'owner') // a pause/schedule change by a tool keeps it too
    // an older record with no field is a Bot's
    const old = { ...(ctx.scheduler.get(mk.id) as Stored) }
    delete old.promptBy
    old.state = 'active' // it was paused by the tool above
    ctx.scheduler.put(old)
    assert.equal(by(mk.id), undefined)
    // the run passes it on as taskAuthor
    const seen: { task?: string; taskAuthor?: string }[] = []
    ctx.loop.runIsolated = (async (o: { task?: string; taskAuthor?: string }) => (seen.push(o), '')) as never
    await ctx.triggers.fireRoutine(mk.id, { label: 'webhook', text: '{}' })
    await hit('PATCH', `/api/routines/${mk.id}`, { prompt: 'tidy notes only' })
    await ctx.triggers.fireRoutine(mk.id, { label: 'webhook', text: '{}' })
    assert.deepEqual(seen.map((s) => [s.task, s.taskAuthor]), [[old.prompt, 'bot'], ['tidy notes only', 'owner']])
    // the classifier payload for an owner routine
    await classify(ctx, { toolName: 'box_shell', surface: 'box_shell', input: { command: 'ls' }, ownerMessages: [], unattended: true, task: 'tidy notes only', taskAuthor: 'owner', agentId: main.id })
    const u = JSON.parse(fake.reviews.at(-1)!.user)
    assert.deepEqual([u.task, u.taskAuthor], ['tidy notes only', 'owner'])
    assert.match(fake.reviews.at(-1)!.system, /taskAuthor owner is the owner's own standing instruction/)
  } finally { server.close(); cleanup() }
})
