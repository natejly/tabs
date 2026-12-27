// A coding task or a crew routine whose run did not start: the owner hears about it, once, and the card goes at the next good start.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { RoutineCode } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { registerEngine } from '../claude-code/engines.js'
import { FakeQuery, Gate, init, installFake } from '../claude-code/fakesdk.js'
import { mem } from '../claude-code/memory.js'
import { setClaudeCliState } from '../claude-code/ownerstart.js'
import { stop } from '../claude-code/runner.js'
import { DEFAULT_CONFIG, saveConfig, sessions } from '../claude-code/store.js'
import { createCrew } from '../crew/store.js'
import { holdOf } from './hold.js'
import { listRuns } from './runs.js'
import type { Stored } from './triggers.js'

const cards = (ctx: Ctx) => ctx.inbox.list().filter((i) => i.id.startsWith('routine-fail:'))
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })

interface World { ctx: Ctx; main: string; pushes: string[]; /** The project is there, or gone. */ project(there: boolean): void; signedIn(on: boolean): void; memory(pct: number): void; task(code?: Partial<RoutineCode>, trigger?: object): string; fire(id: string, event?: string): Promise<void> }
async function world(fn: (w: World) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'rt-start-')))
  g(repo, 'init', '-q', '-b', 'main'); g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  const fake = installFake(Array.from({ length: 4 }, () => [init(), { wait: new Gate().promise }]))
  const level = mem.level
  const pushes: string[] = []
  ctx.triggers.notifier = { push: async (_c, _a, p) => (pushes.push(p.title ?? ''), 'sent') }
  const main = ctx.agents.ensureMain().id
  const w: World = {
    ctx, main, pushes,
    project: (there) => void saveConfig(ctx, { ...DEFAULT_CONFIG, auth: 'cli', repos: there ? [{ id: 'r1', label: 'r1', path: repo, base: 'main' }] : [] }),
    signedIn: (on) => setClaudeCliState(async () => on),
    memory: (pct) => { mem.level = () => pct },
    task: (code, trigger = { kind: 'cron', cron: '0 3 * * *' }) => ctx.scheduler.create(main, { name: 'Nightly', prompt: 'check the build', trigger, code: { repoId: 'r1', engine: 'claude-code', destination: 'new', send: 'queue', ...code } } as never).id,
    fire: (id, event) => ctx.triggers.fireRoutine(id, event ? { label: 'webhook', text: event } : undefined),
  }
  try {
    w.project(true); w.signedIn(true); w.memory(50)
    await fn(w)
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); mem.level = level; cleanup(); fs.rmSync(repo, { recursive: true, force: true })
  }
}

test('a coding task that cannot start three nights in a row: one card and one push, gone once it starts', () => world(async (w) => {
  const id = w.task()
  w.project(false)
  for (let i = 0; i < 3; i++) await w.fire(id)
  const [card] = cards(w.ctx)
  assert.deepEqual([cards(w.ctx).length, w.pushes], [1, ['Nightly did not run: its project is gone']])
  assert.match(card!.summary, /Edit the task to pick another\. \(3 times in a row\)/)
  assert.deepEqual(card!.actions!.map((a) => [a.label, a.navigate]), [['Open routines', 'settings:bots'], ['Run now', undefined]])
  // Another reason the next night updates the same card.
  w.project(true); w.signedIn(false)
  await w.fire(id)
  assert.deepEqual([cards(w.ctx).length, cards(w.ctx)[0]!.title, w.pushes.length], [1, 'Nightly did not run: its coding tool is not ready', 1])
  assert.match(cards(w.ctx)[0]!.summary, /^Sign in to Claude Code/)
  assert.equal(cards(w.ctx)[0]!.actions![0]!.navigate, 'settings:models')
  // "Run now" that fails at once: the press closes the old card, not the new one.
  await w.ctx.inbox.act(cards(w.ctx)[0]!.id, 'run', { owner: true })
  await waitFor(() => listRuns(w.ctx, id).length === 5 && !w.ctx.triggers.busy(id))
  assert.equal(cards(w.ctx).length, 1)
  w.signedIn(true)
  await w.ctx.inbox.act(cards(w.ctx)[0]!.id, 'run', { owner: true })
  await waitFor(() => listRuns(w.ctx, id).length === 6 && !w.ctx.triggers.busy(id))
  assert.equal(w.ctx.scheduler.get(id)!.lastResult?.outcome, 'reported')
  assert.equal(cards(w.ctx).length, 0)
}))

test('low memory, a discarded session and a tool that only takes the owner\'s work each say so', () => world(async (w) => {
  const low = w.task()
  w.memory(5)
  await w.fire(low)
  assert.deepEqual([cards(w.ctx)[0]!.title, cards(w.ctx)[0]!.summary], ['Nightly did not run: this computer is low on memory', 'Free memory is 5%, below 20%.'])
  w.memory(50)
  await w.fire(low)
  assert.equal(cards(w.ctx).length, 0)

  const s = sessions(w.ctx).list()[0]!
  await stop(w.ctx, s.id)
  sessions(w.ctx).put({ ...sessions(w.ctx).get(s.id)!, discardedAt: 1 })
  const gone = w.task({ destination: 'continue', sessionId: s.id })
  await w.fire(gone)
  assert.equal(cards(w.ctx)[0]!.title, 'Nightly did not run: its session was discarded')
  w.ctx.scheduler.remove(gone)
  assert.equal(cards(w.ctx).length, 0)

  registerEngine({ id: 'codex', enforcesAsk: true, attendedOnly: true, hint: 'h', admit: () => {}, isProcess: () => false, status: async () => ({ ready: true, models: [] }), query: (_c, _r, o) => new FakeQuery(o.prompt, o.options, [init()]).asQuery() as never })
  await w.fire(w.task({ engine: 'codex' }))
  assert.equal(cards(w.ctx)[0]!.title, 'Nightly did not run: its coding tool takes work only from you')
  assert.doesNotMatch(cards(w.ctx)[0]!.summary, /Ask the owner/)
}))

test('a busy session is no news, unless the run was for an event or a one-off', () => world(async (w) => {
  await w.fire(w.task()) // the session everything below goes to; its turn never ends
  const sessionId = sessions(w.ctx).list()[0]!.id
  const id = w.task({ destination: 'continue', sessionId })
  await w.fire(id)
  await w.fire(id)
  assert.deepEqual(listRuns(w.ctx, id).map((r) => r.status), ['skipped', 'queued'])
  assert.deepEqual([cards(w.ctx).length, w.pushes.length], [0, 0])

  w.ctx.scheduler.update(id, { trigger: { kind: 'webhook' } })
  await w.fire(id, 'order 41')
  assert.deepEqual([cards(w.ctx).length, cards(w.ctx)[0]!.title], [1, 'Nightly did not run: its session is busy'])
  assert.match(cards(w.ctx)[0]!.summary, /Its event is kept\./)
  assert.match(holdOf(w.ctx, id)!.events[0]!.text, /order 41/)
  w.ctx.scheduler.remove(id)

  await stop(w.ctx, sessionId)
  sessions(w.ctx).put({ ...sessions(w.ctx).get(sessionId)!, state: 'queued' }) // waiting for a free slot
  await w.fire(w.task({ destination: 'continue', sessionId }))
  assert.equal(cards(w.ctx).length, 0)
  await w.fire(w.task({ destination: 'continue', sessionId }, { kind: 'once', at: Date.now() + 60_000 }))
  assert.equal(cards(w.ctx)[0]!.title, 'Nightly did not run: its session is busy')
}))

test('a gate script that let the run go is no event: a busy session is still no news', () => world(async (w) => {
  w.ctx.settings.put({ routineGateScripts: true }, 'owner')
  await w.fire(w.task())
  const id = w.task({ destination: 'continue', sessionId: sessions(w.ctx).list()[0]!.id })
  w.ctx.scheduler.update(id, { gate: 'echo "gate-message: 3 new commits"' })
  await w.fire(id)
  await w.fire(id)
  assert.deepEqual(listRuns(w.ctx, id).map((r) => r.status), ['skipped', 'queued'])
  assert.deepEqual([cards(w.ctx).length, w.pushes.length], [0, 0])
}))

test('a coding task that errors paused is back on once "Run now" starts it; one the owner paused is not', () => world(async (w) => {
  const auto = w.task(), byHand = w.task()
  const row = (id: string) => w.ctx.scheduler.get(id) as Stored
  w.ctx.scheduler.put({ ...row(auto), state: 'paused', pausedBy: 'errors', errStreak: 5 }) // it was a plain routine when the errors paused it, and was then pointed at a project
  w.ctx.scheduler.update(byHand, { paused: true })
  w.project(false)
  await w.ctx.triggers.fireRoutine(auto, undefined, { manual: true })
  assert.equal(row(auto).state, 'paused')
  assert.match(cards(w.ctx)[0]!.summary, /Paused after repeated errors\./)
  w.project(true)
  for (const id of [auto, byHand]) await w.ctx.triggers.fireRoutine(id, undefined, { manual: true })
  assert.deepEqual([row(auto).state, row(auto).pausedBy, row(auto).errStreak, cards(w.ctx).length], ['active', undefined, 0, 0])
  assert.ok(row(auto).nextRunAt)
  assert.deepEqual([row(byHand).lastResult?.outcome, row(byHand).state, row(byHand).nextRunAt], ['reported', 'paused', null])
}))

test('a crew routine whose message cannot be sent: one card and one push, gone at the next good one', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    ctx.agents.ensureMain()
    const crew = createCrew(ctx, { name: 'Trip', memberIds: ['Ben', 'Cy'].map((name) => ctx.agents.create({ name, instructions: name }).id) })
    const pushes: string[] = []
    ctx.triggers.notifier = { push: async (_c, _a, p) => (pushes.push(p.title ?? ''), 'sent') }
    const r = ctx.scheduler.create(crew.id, { name: 'Plan', prompt: 'plan the day', cron: '0 9 * * *' })
    ctx.loop.sendPrompt = (async () => { throw new Error('This crew has no Bots.') }) as never
    for (let i = 0; i < 3; i++) await ctx.triggers.fireRoutine(r.id)
    assert.deepEqual([cards(ctx).length, pushes], [1, ['Plan did not run: it failed']])
    assert.match(cards(ctx)[0]!.summary, /^This crew has no Bots\. \(3 times in a row\)/)
    ctx.loop.sendPrompt = (async () => ({ dispatched: true, mode: 'started' })) as never
    await ctx.triggers.fireRoutine(r.id)
    assert.equal(cards(ctx).length, 0)
  } finally { cleanup() }
})
