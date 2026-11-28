import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { widgetPoster } from '../../toolpipeline.js'
import type { Ctx } from '../../ctx.js'
import type { TurnState } from '../../tools/types.js'
import { looksVerified } from '../../feel.js'
import { noteFor, sizeOf } from './size.js'

test('sizeOf table', () => {
  const chat = ['thanks!', 'hi', 'what time is it', 'what is the capital of France?', 'ok sounds good', 'who won the game last night']
  const task = ['fix the login bug', 'write a summary of this thread', 'debug why the build is slow', 'compare Postgres and MySQL for me']
  const big = ['build the whole app end to end', 'audit the entire codebase thoroughly']
  chat.push('whats the update on the kigo audit', "what's the status of the deploy", 'any update?', "how's the refactor going", 'is the build done yet', 'did the audit finish', 'where are we on the migration', 'progress on the review?', 'staus?', 'lmk', 'update?')
  task.push('update the README and fix the build', 'check the status of every PR and fix the failing ones', 'what is the status of the deploy and then fix it')
  big.push('build a status page for the app')
  task.push('is there a way to fix the build so the tests are working')
  chat.push('what is the best approach at scale for building the pipeline', 'any way we can get the migration done by Friday?') // old size: chat (no action word); must not be matched by STATUS for the wrong reason
  big.push('is there any way to build an app that\'s working offline')
  for (const t of chat) assert.equal(sizeOf(t), 'chat', t)
  for (const t of task) assert.equal(sizeOf(t), 'task', t)
  for (const t of big) assert.equal(sizeOf(t), 'big', t)
})

test('sizeOf: length and question count alone are task at most; pasted material does not count', () => {
  assert.equal(sizeOf('one? two? three? four?'), 'task')
  assert.equal(sizeOf('word '.repeat(160)), 'task')
  const log = Array.from({ length: 40 }, (_, i) => `2026-11-0${i % 9} 12:00:${i} ERROR worker pool exhausted while handling request`).join('\n')
  assert.notEqual(sizeOf(`${log}\n\nwhat does this mean?`), 'big')
  assert.equal(sizeOf(`${log}\n\nwhat does this mean?`), 'chat')
  assert.equal(sizeOf('```\n' + 'const x = 1\n'.repeat(80) + '```\nfix this'), 'task')
  assert.equal(sizeOf('> ' + 'quoted words '.repeat(100) + '\nthanks'), 'chat')
  assert.equal(sizeOf('build me a system that watches my inbox, sorts mail by urgency, drafts replies for the important ones and pings me on my phone'), 'big')
  assert.equal(sizeOf(`${log}\n\nbuild the whole app around this`), 'big')
})

test('sizeOf: a typed multi-line request with no fence or quote is sized on what it says, not stripped as a paste', () => {
  const six = ['build the whole app', 'it should watch my inbox', 'sort mail by urgency', 'draft replies', 'ping my phone', 'keep it simple'].join('\n')
  assert.equal(sizeOf(six), 'big')
  assert.equal(sizeOf(six.split('\n').slice(0, 4).join('\n')), 'big')
})

test('noteFor matrix', () => {
  const has = (l: 'off' | 'normal' | 'high', s: 'chat' | 'task' | 'big') => noteFor(l, s)
  for (const s of ['chat', 'task', 'big'] as const) assert.equal(has('off', s), undefined)
  assert.equal(has('normal', 'chat'), undefined)
  assert.equal(has('normal', 'task'), undefined)
  assert.match(has('normal', 'big')!, /ambition_plan/)
  assert.doesNotMatch(has('normal', 'big')!, /red-team/)
  assert.equal(has('high', 'chat'), undefined)
  assert.match(has('high', 'task')!, /<ambition>.*ambition_plan.*<\/ambition>/s)
  assert.doesNotMatch(has('high', 'task')!, /red-team/)
  assert.match(has('high', 'big')!, /red-team/)
})

const setup = () => {
  const m = makeCtx(new FakeClaude([]))
  const agent = m.ctx.agents.ensureMain()
  const plugin = m.ctx.plugins.get('ambition')!
  const turn = (): TurnState => ({ quiet: false, tainted: false, sources: new Set(), source: 'user' })
  const t = { agent, tAgentId: agent.id, tSessionId: agent.currentSessionId, mSessionId: agent.currentSessionId }
  const call = (tn: TurnState, i: Record<string, unknown>) =>
    plugin.tools[0]!.run(i, { ctx: m.ctx, t, turn: tn, widget: widgetPoster(m.ctx, 'ambition', t, tn, 'u1') } as never)
  const ran = (ctx: Ctx, name: string, input: Record<string, unknown>, output: string, status: 'done' | 'error' = 'done') =>
    ctx.tx.add(agent.id, agent.currentSessionId, { kind: 'tool_call', toolUseId: name, name, input, status, output, startedAt: Date.now() })
  const cards = () => m.ctx.tx.page(agent.id, undefined, 100, agent.currentSessionId).filter((e) => e.body.kind === 'widget' && e.body.type === 'ambition.plan')
  const data = () => (cards()[0]!.body as { data: { verdict?: string }; fallback: string }).data
  return { ...m, agent, plugin, turn, t, call, ran, cards, data }
}
const PLAN = { altitude: 'crash-free app', depth: 'read the crash logs', range: 'SRE', verify: 'run the tests' }

test('ambition_plan posts one card per turn and updates it; pass without a check is unverified', async () => {
  const s = setup()
  const tn = s.turn()
  await s.call(tn, PLAN)
  await s.call(tn, { verdict: 'pass', evidence: 'looks right', judge: 'owner' })
  assert.equal(s.cards().length, 1)
  assert.equal(s.data().verdict, 'unverified')
  const t0 = s.turn()
  await s.call(t0, PLAN)
  await s.call(t0, { verdict: 'pass', judge: 'tool' })
  assert.equal((s.cards()[1]!.body as { data: { judge?: string } }).data.judge, undefined, 'an unbacked claim is not shown as the checker')
  assert.match((s.data() as { reason?: string }).reason ?? '', /No test/)
  assert.match((s.cards()[0]!.body as { fallback: string }).fallback, /^Goal: crash-free app · Check: run the tests · Not verified: No test, tool run or verifier worker ran/)
  const t2 = s.turn()
  await s.call(t2, PLAN)
  assert.equal(s.cards().length, 3, 'a new turn gets its own card')
  s.cleanup()
})

test('ambition_plan: pass stays with a successful verified call, or a read-back for judge tool', async () => {
  const s = setup()
  const tn = s.turn()
  await s.call(tn, PLAN)
  s.ran(s.ctx, 'bash', { command: 'pnpm test' }, '12 pass')
  await s.call(tn, { verdict: 'pass', evidence: '12 pass', judge: 'tests' })
  assert.equal(s.data().verdict, 'pass')
  const t2 = s.turn()
  await s.call(t2, PLAN)
  s.ran(s.ctx, 'file_create', { path: 'notes/a.md', text: 'hi' }, 'created')
  s.ran(s.ctx, 'file_read', { path: 'notes/a.md' }, 'hi')
  assert.match(await s.call(t2, { verdict: 'pass', judge: 'tool' }), /pass/)
  s.cleanup()
})

test('ambition_plan: judge tool with only an unrelated finished tool call is not verified', async () => {
  const s = setup()
  const tn = s.turn()
  await s.call(tn, PLAN)
  s.ran(s.ctx, 'web_search', { query: 'what is 17*23' }, 'results')
  s.ran(s.ctx, 'file_read', { path: 'other.md' }, 'never written this turn')
  await s.call(tn, { verdict: 'pass', judge: 'tool' })
  assert.equal(s.data().verdict, 'unverified')
  assert.match((s.cards()[0]!.body as { fallback: string }).fallback, /Not verified/)
  s.cleanup()
})

test('looksVerified: read-back, clean build, created doc fetch; not an unwritten read or a failed build', () => {
  const w = { name: 'file_create', input: { path: 'a.md' }, output: 'ok', isError: false }
  assert.equal(looksVerified('file_read', { path: 'a.md' }, 'x', false, [w]), true)
  assert.equal(looksVerified('file_read', { path: 'b.md' }, 'x', false, [w]), false)
  assert.equal(looksVerified('file_read', { path: 'a.md' }, 'x', false, [{ ...w, isError: true }]), false)
  assert.equal(looksVerified('file_read', { path: 'a.md' }, 'x', false), false)
  assert.equal(looksVerified('bash', { command: 'pnpm build' }, 'done in 2s', false), true)
  assert.equal(looksVerified('bash', { command: 'pnpm build' }, 'src/a.ts error TS2322: bad', false), false)
  assert.equal(looksVerified('bash', { command: 'pnpm lint' }, '', true), false)
  const d = { name: 'docs_create', input: { title: 't' }, output: 'Created doc id d1 https://docs.google.com/document/d/d1', isError: false }
  assert.equal(looksVerified('docs_read', { id: 'd1' }, 'text', false, [d]), true)
  assert.equal(looksVerified('docs_read', { id: 'zz' }, 'text', false, [d]), false)
  assert.equal(looksVerified('web_fetch', { url: 'https://docs.google.com/document/d/d1' }, 'text', false, [d]), true)
  assert.equal(looksVerified('web_fetch', { url: 'https://example.com' }, 'text', false, [d]), false)
})

test('ambition_plan: judge tests needs a real test run; a plain read stays unverified; verifier needs a done worker', async () => {
  const s = setup()
  const tn = s.turn()
  await s.call(tn, PLAN)
  s.ran(s.ctx, 'file_read', { path: 'a.ts' }, 'contents')
  await s.call(tn, { verdict: 'pass', judge: 'tests' })
  assert.equal(s.data().verdict, 'unverified')
  await s.call(tn, { verdict: 'pass', judge: 'verifier' })
  assert.equal(s.data().verdict, 'unverified')
  s.ran(s.ctx, 'task', { prompt: 'check' }, 'ok')
  await s.call(tn, { verdict: 'pass', judge: 'verifier' })
  assert.equal(s.data().verdict, 'pass')
  s.cleanup()
})

test('ambition_plan: a lone closing call in a non-user turn counts earlier tool calls since the owner request', async () => {
  const s = setup()
  s.ctx.tx.add(s.agent.id, s.agent.currentSessionId, { kind: 'user_message', text: 'find the best one', initiator: 'user' } as never)
  s.ran(s.ctx, 'bash', { command: 'pnpm test' }, '3 pass')
  const tn: TurnState = { quiet: false, tainted: false, sources: new Set(), source: 'routine', startedAt: Date.now() + 60_000 }
  await s.call(tn, { verdict: 'pass', judge: 'tool', evidence: 'page read' })
  assert.equal(s.data().verdict, 'pass')
  assert.equal((s.data() as { reason?: string }).reason, undefined)
  assert.match((s.cards()[0]!.body as { fallback: string }).fallback, /^Verified: page read$/)
  assert.doesNotMatch((s.cards()[0]!.body as { fallback: string }).fallback, /[↑⌖⇄]/)
  s.cleanup()
})

test('ambition_plan: reason is set on a downgraded pass and cleared by a later real pass', async () => {
  const s = setup()
  const tn = s.turn()
  await s.call(tn, { verdict: 'pass', judge: 'tool' })
  assert.match((s.data() as { reason?: string }).reason ?? '', /No test/)
  s.ran(s.ctx, 'bash', { command: 'pnpm build' }, 'built')
  await s.call(tn, { verdict: 'pass', judge: 'tool' })
  assert.equal(s.data().verdict, 'pass')
  assert.equal((s.data() as { reason?: string }).reason, undefined)
  s.cleanup()
})

test('turnEnd marks a planned turn with tools and no verdict as unverified', async () => {
  const s = setup()
  const tn = s.turn()
  await s.call(tn, PLAN)
  await s.plugin.turnEnd!(s.ctx, s.t as never, tn, { finalText: '', startedAt: 0, signal: new AbortController().signal })
  assert.equal(s.data().verdict, undefined, 'no tools ran: left alone')
  s.ran(s.ctx, 'bash', { command: 'ls' }, 'a')
  await s.plugin.turnEnd!(s.ctx, s.t as never, tn, { finalText: '', startedAt: 0, signal: new AbortController().signal })
  assert.equal(s.data().verdict, 'unverified')
  s.cleanup()
})

test('notes hook: gated by agent.ambition (default high)', async () => {
  const s = setup()
  const note = (text: string) => s.plugin.notes!(s.ctx, s.ctx.agents.get(s.agent.id)!, { text }, () => true)
  assert.equal(await note('thanks!'), undefined)
  assert.match((await note('fix the login bug'))!.text, /ambition_plan/)
  s.ctx.agents.update(s.agent.id, { ambition: 'off' })
  assert.equal(await note('fix the login bug'), undefined)
  s.cleanup()
})

test('Agent.ambition: validated on PATCH and persisted; always on for a new Bot without the plugin listed', async () => {
  const s = setup()
  const app = createApp(s.ctx, 'tok')
  const H = { authorization: 'Bearer tok', 'content-type': 'application/json' }
  const bad = await app.request(`/api/agents/${s.agent.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ ambition: 'insane' }) })
  assert.equal(bad.status, 400)
  const ok = await app.request(`/api/agents/${s.agent.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ ambition: 'normal' }) })
  assert.equal(ok.status, 200)
  assert.equal(s.ctx.agents.get(s.agent.id)!.ambition, 'normal')
  assert.ok(s.ctx.plugins.idsFor(s.ctx.agents.get(s.agent.id)!).includes('ambition'))
  s.cleanup()
})
