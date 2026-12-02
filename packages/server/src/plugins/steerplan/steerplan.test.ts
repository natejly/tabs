import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { loadCheckpoint, nextStep, openSteps, saveCheckpoint, stepsFrom } from '../../checkpoint.js'
import { createApp } from '../../http.js'
import { createFakeClaude } from '../../providers/fake.js'
import type { TurnRequest } from '../../claude.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { editStep, skipStep } from './steer.js'

const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
const steps3 = (s1 = 'in_progress', s2 = 'pending', s3 = 'pending') => [{ id: 's1', content: 'one', status: s1 }, { id: 's2', content: 'two', status: s2 }, { id: 's3', content: 'three', status: s3 }]
const tail = (r: TurnRequest) => JSON.stringify(r.messages.at(-1)?.content)

/** A read-only tool that waits for the test: lets Pause land while a call is in flight. */
const latch = { started: false, go: () => {} }
const slow: PluginManifest = {
  id: 'slowtool', name: 'Slow', icon: 'x', version: '1', description: 'slow', hot: ['slow_step'], outbound: [], defaultEnabled: false,
  tools: [{ name: 'slow_step', description: 'waits', properties: {}, required: [], readOnly: true, summary: () => 'slow', run: () => new Promise<string>((r) => { latch.started = true; latch.go = () => r('slow done') }) }],
}

const setup = (script: ConstructorParameters<typeof FakeClaude>[0]) => {
  const claude = new FakeClaude(script)
  const m = makeCtx(claude, undefined, [slow])
  const main = m.ctx.agents.ensureMain()
  m.ctx.agents.update(main.id, { plugins: ['core', 'slowtool'] })
  const app = createApp(m.ctx, 'tok')
  const sid = () => m.ctx.agents.get(main.id)!.currentSessionId
  const post = (path: string, body: object) => app.request(`/api/steerplan/${path}`, { method: 'POST', headers: H, body: JSON.stringify({ agentId: main.id, sessionId: sid(), ...body }) })
  const card = () => [...m.ctx.tx.page(main.id, undefined, 200, sid())].reverse().find((e): e is Entry & { body: Extract<Entry['body'], { kind: 'plan' }> } => e.body.kind === 'plan')!
  return { ...m, claude, main, app, post, card, sid }
}

test('a skipped step is not next, an edit replaces the instruction, and the model is told even when it rewrites its list', async () => {
  let r2: TurnRequest | undefined
  let owner: ReturnType<typeof setup>
  const s = setup([
    [toolUse('p', 'todo_write', { todos: steps3() })],
    () => { skipStep(owner.ctx, owner.main.id, owner.sid(), 's3', true); editStep(owner.ctx, owner.main.id, owner.sid(), 's2', '  two,   but only the cheap ones '); return [toolUse('p2', 'todo_write', { todos: steps3('completed', 'in_progress', 'pending') })] },
    (req) => { r2 = req; return [text('done')] },
    [text('done again')],
  ])
  owner = s
  try {
    // The owner acts between the two todo_write calls, while the model "thinks" (the routes call these same functions).
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u', text: 'go', initiator: 'user' })
    await s.ctx.loop.idle(s.main.id)
    const note = r2 ? tail(r2) : ''
    assert.match(note, /owner-plan-changes/)
    assert.match(note, /Skip s3 \\"three\\"/)
    assert.match(note, /s2 now reads: \\"two, but only the cheap ones\\"/)
    const c = s.card().body.todos
    assert.equal(c.find((t) => t.id === 's3')?.status, 'cancelled')
    assert.equal(c.find((t) => t.id === 's3')?.skipped, true)
    assert.equal(c.find((t) => t.id === 's2')?.content, 'two, but only the cheap ones')
    assert.equal(c.find((t) => t.id === 's2')?.edited, true)
  } finally { s.cleanup() }
})

test('skip and edit refuse a step that has started or is not there; restore only brings back the owner\'s own skip', async () => {
  const s = setup([[toolUse('p', 'todo_write', { todos: steps3() })], [toolUse('slow', 'slow_step', {})], [text('ok')], [text('ok')]])
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u', text: 'go', initiator: 'user' })
    await waitFor(() => latch.started)
    assert.equal((await s.post('skip', { id: 's1', skip: true })).status, 409) // running
    assert.equal((await s.post('edit', { id: 's1', text: 'x' })).status, 409)
    assert.equal((await s.post('skip', { id: 'nope', skip: true })).status, 404)
    assert.equal((await s.post('skip', { id: 's2', skip: false })).status, 409) // not skipped
    assert.equal((await s.post('skip', { id: 's2', skip: true })).status, 200)
    assert.equal(s.card().body.todos.find((t) => t.id === 's2')?.status, 'cancelled')
    assert.equal((await s.post('skip', { id: 's2', skip: false })).status, 200)
    assert.equal(s.card().body.todos.find((t) => t.id === 's2')?.status, 'pending')
    assert.equal(s.card().body.todos.find((t) => t.id === 's2')?.skipped, undefined)
    latch.go()
    await s.ctx.loop.idle(s.main.id)
  } finally { s.cleanup() }
})

test('pause waits for the running tool, holds at the boundary, resume continues', async () => {
  latch.started = false
  const s = setup([[toolUse('p', 'todo_write', { todos: steps3('completed', 'completed', 'completed') })], [toolUse('slow', 'slow_step', {})], [text('finished')]])
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u', text: 'go', initiator: 'user' })
    await waitFor(() => latch.started)
    assert.equal((await s.post('pause', { paused: true })).status, 200)
    assert.equal(s.card().body.pause, 'next') // asked, the tool is still running
    assert.equal(s.claude.calls.length, 2)
    latch.go() // the call finishes; the model must not be asked again
    await waitFor(() => s.card().body.pause === 'held')
    await new Promise((r) => setTimeout(r, 250))
    assert.equal(s.claude.calls.length, 2, 'held at the boundary: no new model call')
    assert.ok(s.ctx.loop.hasActiveRun(s.main.id))
    assert.equal((await s.post('pause', { paused: false })).status, 200)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.claude.calls.length, 3)
    assert.equal(s.card().body.pause, undefined)
  } finally { s.cleanup() }
})

test('stop while paused ends the run and the next run is not paused', async () => {
  latch.started = false
  const s = setup([[toolUse('p', 'todo_write', { todos: steps3('completed', 'completed', 'completed') })], [toolUse('slow', 'slow_step', {})], [text('never asked')], [text('next run fine')]])
  try {
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u', text: 'go', initiator: 'user' })
    await waitFor(() => latch.started)
    await s.post('pause', { paused: true })
    latch.go()
    await waitFor(() => s.card().body.pause === 'held')
    s.ctx.loop.interrupt(s.main.id)
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.claude.calls.length, 2, 'the held run never asked the model again')
    assert.equal(s.card().body.pause, undefined)
    await s.ctx.loop.sendPrompt({ agentId: s.main.id, messageId: 'u2', text: 'again', initiator: 'user' })
    await s.ctx.loop.idle(s.main.id)
    assert.equal(s.claude.calls.length, 3)
  } finally { s.cleanup() }
})

test('pause is refused while the Bot is not running', async () => {
  const s = setup([])
  try { assert.equal((await s.post('pause', { paused: true })).status, 409) } finally { s.cleanup() }
})

test('with the next step skipped, the step after it is next (a skipped step is never the one to run)', () => {
  const s = setup([])
  try {
    const cp = { sessionId: s.sid(), source: 'user' as const, effects: [], todos: stepsFrom(steps3('completed', 'pending', 'pending') as never) }
    saveCheckpoint(s.ctx.db, s.main.id, cp)
    s.ctx.tx.add(s.main.id, s.sid(), { kind: 'plan', todos: cp.todos.map((t) => ({ id: t.id, content: t.content, status: t.status, dependsOn: t.dependsOn })) })
    skipStep(s.ctx, s.main.id, s.sid(), 's2', true)
    const now = loadCheckpoint(s.ctx.db, s.main.id)!
    assert.equal(nextStep(now.todos)?.id, 's3')
    assert.match(openSteps(now, s.sid()).map((x) => x.id).join(), /^s3$/)
  } finally { s.cleanup() }
})

test('the scripted fake provider (what the e2e harness runs) drives a plan: skip, pause at the boundary, resume', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'steerplan-'))
  const file = path.join(dir, 'script.json')
  const plan = (a: string, b: string, c: string, d: string) => ({ todos: [{ id: 's1', content: 'Find venues', status: a }, { id: 's2', content: 'Get quotes', status: b }, { id: 's3', content: 'Email the venue', status: c }, { id: 's4', content: 'Hold the date', status: d }] })
  fs.writeFileSync(file, JSON.stringify({ steer: { match: 'steer demo', tool: '', input: {}, steps: [{ tool: 'todo_write', input: plan('in_progress', 'pending', 'pending', 'pending') }, { tool: 'todo_write', holdMs: 600, input: plan('completed', 'in_progress', 'pending', 'pending') }, { tool: 'todo_write', input: plan('completed', 'completed', 'completed', 'completed') }] } }))
  process.env.BOATHOUSE_FAKE_SCRIPT = file
  const m = makeCtx(createFakeClaude())
  const main = m.ctx.agents.ensureMain()
  const app = createApp(m.ctx, 'tok')
  const sid = m.ctx.agents.get(main.id)!.currentSessionId
  const post = (p: string, b: object) => app.request(`/api/steerplan/${p}`, { method: 'POST', headers: H, body: JSON.stringify({ agentId: main.id, sessionId: sid, ...b }) })
  const card = () => [...m.ctx.tx.page(main.id, undefined, 200, sid)].reverse().find((e) => e.body.kind === 'plan')!.body as Extract<Entry['body'], { kind: 'plan' }>
  try {
    await m.ctx.loop.sendPrompt({ agentId: main.id, messageId: 'u', text: 'steer demo', initiator: 'user' })
    await waitFor(() => m.ctx.tx.page(main.id, undefined, 200, sid).some((e) => e.body.kind === 'plan'))
    assert.equal((await post('skip', { id: 's3', skip: true })).status, 200)
    assert.equal((await post('edit', { id: 's4', text: 'Hold the date for Friday' })).status, 200)
    assert.equal((await post('pause', { paused: true })).status, 200)
    await waitFor(() => card().pause === 'held')
    const held = card()
    assert.equal(held.todos.find((t) => t.id === 's3')?.skipped, true)
    assert.equal(held.todos.find((t) => t.id === 's4')?.content, 'Hold the date for Friday')
    await post('pause', { paused: false })
    await m.ctx.loop.idle(main.id)
    assert.equal(card().pause, undefined)
  } finally { delete process.env.BOATHOUSE_FAKE_SCRIPT; m.cleanup(); fs.rmSync(dir, { recursive: true, force: true }) }
})
