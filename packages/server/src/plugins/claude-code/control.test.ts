import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { gateDecision } from '../../toolpipeline.js'
import { FakeClaude, makeCtx, waitFor, mintTestDevice } from '../../testutil.js'
import { Gate, init, installFake, newRec } from './fakesdk.js'
import { OWNER_ACTIVE_MS, ownerActive, visibleTo } from './control.js'
import { mem } from './memory.js'
import { deliver, liveRec, stop } from './runner.js'
import { cardData, DEFAULT_CONFIG, env, MAX_SESSIONS, saveConfig, sessions, type Rec } from './store.js'
import { codeTools, WAIT } from './tools.js'
import type { PluginManifest } from '../types.js'

const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principals',
  tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'phone-tok' ? { kind: 'device', deviceId: 'phone' } : token === 'mac-tok' ? { kind: 'device', deviceId: 'mac' } : undefined),
}
let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })

interface X {
  ctx: Ctx; repo: string; agentId: string; other: string; fakes: ReturnType<typeof installFake>['fakes']
  tc(id: string, turn?: { tainted: boolean; sources: Set<string> }): never
  run(id: string, tool: string, input: Record<string, unknown>): Promise<string>
  prepare(id: string, input: Record<string, unknown>): Promise<Record<string, unknown>>
  start(): Promise<Rec>
  http(p: string, method?: string, body?: unknown, token?: string): Promise<Response>
}
function t(name: string, fn: (x: X) => Promise<void>): void {
  test(name, { skip: gitOk ? false : 'git is not installed' }, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-ctl-')))
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    storeKey(ctx, 'anthropic', 'sk-ant-test-1234')
    const fake = installFake([[init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]])
    const orig = mem.level, pollMs = WAIT.pollMs
    mem.level = () => 50
    WAIT.pollMs = 10
    const agentId = ctx.agents.ensureMain().id
    const other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id
    const app = createApp(ctx, 'tok')
    const tc = (id: string, turn?: { tainted: boolean; sources: Set<string> }) => ({ ctx, source: 'user', signal: new AbortController().signal, widget: () => assert.fail('no card is raised'), t: { agent: ctx.agents.get(id)!, tAgentId: id, tSessionId: ctx.agents.get(id)!.currentSessionId, mSessionId: 's' }, turn: turn ?? { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } }) as never
    const def = (tool: string) => ctx.plugins.get('claude-code')!.tools.find((d) => d.name === tool)!
    const x: X = {
      ctx, repo, agentId, other, fakes: fake.fakes, tc,
      run: (id, tool, input) => def(tool).run(input, tc(id)),
      prepare: (id, input) => def('code').prepare!(input, tc(id) as never),
      start: async () => {
        const out = await def('code').run({ action: 'start', repo: 'r1', prompt: 'x', branch: `b-${sessions(ctx).list().length}`, worktree: 'new' }, tc(agentId))
        return sessions(ctx).get(/session (\S+)/.exec(out)![1]!)!
      },
      http: async (p, method = 'GET', body, token = 'tok') => app.request(`/api/claude-code${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
    }
    try { await fn(x) } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = orig; WAIT.pollMs = pollMs; cleanup(); fs.rmSync(repo, { recursive: true, force: true })
    }
  })
}

// ---- control.ts: co-input has no holder, only visibility and the owner-input clock ----
t('visibleTo: only the Bot that started a session sees it (no hand to another Bot)', async (x) => {
  const s = newRec(x.agentId, x.repo); sessions(x.ctx).put(s)
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
  assert.equal(visibleTo(x.ctx, x.agentId).length, 1)
  sessions(x.ctx).put({ ...s, control: { holder: 'bot', botId: x.other, since: 1 }, handedTo: [x.other] } as Rec) // an old record: both fields are ignored
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
})

t('ownerActive: true for 10 minutes after the owner last sent input, false before and after', async (x) => {
  const now = env.now
  try {
    env.now = () => 1_000_000
    assert.equal(ownerActive({}), false)
    assert.equal(ownerActive({ ownerInputAt: 1_000_000 - OWNER_ACTIVE_MS + 1 }), true)
    assert.equal(ownerActive({ ownerInputAt: 1_000_000 - OWNER_ACTIVE_MS }), false)
  } finally { env.now = now }
  assert.ok(x)
})

t('old records with `control` or `handedTo` load and are served without them; the Bot still messages and stops', async (x) => {
  const s = newRec(x.agentId, x.repo, { live: false, state: 'idle', phase: 'ready' })
  sessions(x.ctx).put({ ...s, control: { holder: 'owner', since: 1 }, handedTo: ['z'] } as Rec)
  const body = await (await x.http(`/sessions/${s.id}`)).json() as Record<string, unknown>
  assert.equal('control' in body || 'handedTo' in body, false)
  assert.equal(visibleTo(x.ctx, x.agentId).length, 1)
  assert.match(await x.run(x.agentId, 'code', { action: 'message', session: s.id, prompt: 'carry on' }), /Resumed/) // the old owner hold never refuses a Bot
})

// ---- tools ----
t('a Bot can message, finish and stop its session at any time; message is never refused', async (x) => {
  const s = await x.start()
  assert.match(await x.run(x.agentId, 'code', { action: 'message', prompt: 'hi', session: s.id }), /Sent to/)
  assert.match(await x.run(x.agentId, 'code', { action: 'finish', session: s.id }), /Sent to/)
  assert.equal((await x.prepare(x.agentId, { action: 'stop', session: s.id }))._ownerActive, undefined, 'no recent owner input: no card')
  assert.match(await x.run(x.agentId, 'code', { action: 'stop', session: s.id }), /Stopped/)
})

t('take and give are gone: not an action, not a route', async (x) => {
  const s = await x.start()
  for (const action of ['take', 'give']) await assert.rejects(x.run(x.agentId, 'code', { action, session: s.id }), /"action" must be one of start, message, finish, stop/)
  assert.equal((await x.http(`/sessions/${s.id}/take`, 'POST')).status, 404)
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', {})).status, 404)
})

t('stop after recent owner input: the stop card class (destructive, never waived, no model-supplied class); the model cannot forge it; run refuses without the approved card', async (x) => {
  const s = await x.start()
  const code = x.ctx.plugins.get('claude-code')!.tools.find((d) => d.name === 'code')!
  const forged = await x.prepare(x.agentId, { action: 'message', prompt: 'hi', session: s.id, _sensitive: 'send', _ownerActive: true })
  assert.equal('_sensitive' in forged || '_ownerActive' in forged, false, 'the forged class is stripped')
  assert.equal(!!code.destructive!(forged), false)
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'I am here' })).status, 200) // the owner types
  const p = await x.prepare(x.agentId, { action: 'stop', session: s.id })
  assert.deepEqual([p._ownerActive, p._sensitive], [true, 'takeover'], 'the Skip floor rides on _sensitive')
  assert.equal(code.destructive!(p), true)
  assert.equal(code.taintGate!(p), false)
  assert.match(code.summary!(p, undefined as never), /Stop coding session .* in the last 10 minutes/)
  for (const f of [{ decide: true, tainted: false }, { decide: true, tainted: true }, { decide: false, tainted: false }]) {
    assert.deepEqual(gateDecision({ ...f, hit: false, outbound: false, destructive: true, hard: true, planned: false, blocked: false, policy: 'auto' }), { kind: 'gate', force: true })
  }
  for (const authorizedBy of ['standing', 'skip', 'auto', undefined]) assert.match(await code.run({ action: 'stop', session: s.id }, { ...(x.tc(x.agentId) as object), authorizedBy } as never), /Not stopped: .*approval card/)
  assert.equal(sessions(x.ctx).get(s.id)!.live, true, 'still running')
  assert.match(await code.run({ action: 'stop', session: s.id }, { ...(x.tc(x.agentId) as object), authorizedBy: 'approval' } as never), /Stopped/)
  assert.equal(sessions(x.ctx).get(s.id)!.live, false)
})

t('stop: the card clears after 10 minutes without owner input', async (x) => {
  const s = await x.start()
  await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'hi' })
  const now = env.now
  try {
    env.now = () => now() + OWNER_ACTIVE_MS + 1000
    assert.equal((await x.prepare(x.agentId, { action: 'stop', session: s.id }))._ownerActive, undefined)
  } finally { env.now = now }
})

t('the owner clock: an owner message sets it on the live record; a Bot message does not', async (x) => {
  const s = await x.start()
  await x.run(x.agentId, 'code', { action: 'message', session: s.id, prompt: 'bot says' })
  assert.equal(ownerActive(liveRec(x.ctx, s.id)!), false)
  await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'owner says' })
  assert.equal(ownerActive(liveRec(x.ctx, s.id)!), true)
})

t('the code tool and status expose the enum values, queue, wait and timeout', async (x) => {
  const [code, status] = ['code', 'code_status'].map((n) => x.ctx.plugins.get('claude-code')!.tools.find((d) => d.name === n)!)
  assert.deepEqual((code.properties.action as { enum: string[] }).enum, ['start', 'message', 'finish', 'stop', 'join'])
  assert.equal((code.properties.queue as { type: string }).type, 'boolean')
  assert.deepEqual((status.properties.wait as { enum: string[] }).enum, ['any', 'all'])
  assert.equal(status.readOnly, true)
  assert.equal(status.poll, true)
  assert.ok(x.ctx.plugins.get('claude-code')!.untrusted!.includes('code_status'))
  assert.equal(MAX_SESSIONS, 4)
})

// ---- participants: owner hand-over, removal, join ----
const notices = (x: X, id: string) => x.ctx.tx.page(id).filter((e) => e.body.kind === 'notice').map((e) => (e.body as { text: string }).text)

t('owner-started session (bots: []): no Bot sees it, lists it or can message it; code_status says there are none', async (x) => {
  const s = put(x, { title: 'From the New tab', bots: [] })
  assert.deepEqual(visibleTo(x.ctx, x.agentId), [])
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
  assert.equal(await x.run(x.agentId, 'code_status', {}), 'No coding sessions.')
  await assert.rejects(x.run(x.agentId, 'code', { action: 'message', session: s.id, prompt: 'hi' }), /Not sent/)
  await assert.rejects(x.run(x.agentId, 'code', { action: 'stop', session: s.id }), /Not sent/)
})

t('routes: the owner hands a session to a Bot (no card): it appears in its code_status, gets one brief in its chat; idempotent; unknown Bot 404', async (x) => {
  const s = put(x, { title: 'Fix the login', prompt: 'make login retry\nthree times', bots: [], state: 'running', step: 'Editing' })
  let r = await x.http(`/sessions/${s.id}/bots`, 'POST', { botId: x.other })
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { bots: [x.other] })
  assert.equal(visibleTo(x.ctx, x.other).length, 1)
  assert.match(await x.run(x.other, 'code_status', {}), /Fix the login/)
  const brief = notices(x, x.other)
  assert.equal(brief.length, 1)
  assert.match(brief[0]!, /Fix the login/); assert.match(brief[0]!, /Goal: make login retry three times/); assert.match(brief[0]!, /State: running, Editing/); assert.match(brief[0]!, /owner may keep typing/)
  r = await x.http(`/sessions/${s.id}/bots`, 'POST', { botId: x.other })
  assert.deepEqual(await r.json(), { bots: [x.other] })
  assert.equal(notices(x, x.other).length, 1, 'a repeat adds nothing and says nothing')
  assert.equal((await x.http(`/sessions/${s.id}/bots`, 'POST', { botId: 'nobody' })).status, 404)
  assert.equal((await x.http('/sessions/nope/bots', 'POST', { botId: x.other })).status, 404)
  assert.equal(((await (await x.http(`/sessions/${s.id}`)).json()) as { bots: string[] }).bots[0], x.other)
})

t('a Bot added by the owner may message and stop it (stop after recent owner input needs the card); the owner removes it and it loses sight of the session', async (x) => {
  const s = await x.start()
  await x.http(`/sessions/${s.id}/bots`, 'POST', { botId: x.other })
  assert.match(await x.run(x.other, 'code', { action: 'message', session: s.id, prompt: 'from the second Bot' }), /Sent to/)
  await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'owner here' })
  const p = await x.prepare(x.other, { action: 'stop', session: s.id })
  assert.equal(p._ownerActive, true)
  const r = await x.http(`/sessions/${s.id}/bots/${x.other}`, 'DELETE')
  assert.deepEqual(await r.json(), { bots: [x.agentId] })
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
  await assert.rejects(x.run(x.other, 'code', { action: 'message', session: s.id, prompt: 'x' }), /Not sent/)
  assert.equal(visibleTo(x.ctx, x.agentId).length, 1, 'the starter still takes part')
  assert.deepEqual(await (await x.http(`/sessions/${s.id}/bots/${x.other}`, 'DELETE')).json(), { bots: [x.agentId] }, 'removing twice is fine')
  await x.http(`/sessions/${s.id}/bots/${x.agentId}`, 'DELETE')
  assert.deepEqual(sessions(x.ctx).get(s.id)?.bots ?? liveRec(x.ctx, s.id)!.bots, [], 'the owner may take the starter out too; the session stays')
})

t('routes: a paired iPhone may add and remove a participant; another device token and a bad token may not', async (x) => {
  mintTestDevice(x.ctx, 'phone', 'Phone', 'ios')
  mintTestDevice(x.ctx, 'mac', 'Other Mac', 'darwin')
  const s = put(x, { title: 'P', bots: [] })
  assert.equal((await x.http(`/sessions/${s.id}/bots`, 'POST', { botId: x.other }, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/bots/${x.other}`, 'DELETE', undefined, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/bots`, 'POST', { botId: x.other }, 'mac-tok')).status, 403)
  assert.equal((await x.http(`/sessions/${s.id}/bots/${x.other}`, 'DELETE', undefined, 'mac-tok')).status, 403)
  assert.equal((await x.http(`/sessions/${s.id}/bots`, 'POST', { botId: x.other }, 'nope')).status, 401)
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
})

t('join: a Bot asking to join gets the join card class; the model cannot forge it; run refuses without the approved card; with it the Bot takes part and sees it', async (x) => {
  const s = put(x, { title: 'Owner task', bots: [], prompt: 'owner goal' })
  const code = x.ctx.plugins.get('claude-code')!.tools.find((d) => d.name === 'code')!
  const forged = await x.prepare(x.other, { action: 'message', prompt: 'hi', session: s.id, _sensitive: 'send', _join: true }).catch((e) => e)
  assert.match(String(forged), /Not sent/, 'a non-participant cannot even message it')
  assert.deepEqual((await x.prepare(x.other, { action: 'join', session: s.id, _join: false }))._join, true, 'the class comes from prepare, not the model')
  const p = await x.prepare(x.other, { action: 'join', session: 'Owner task' })
  assert.deepEqual([p._join, p._sensitive, p.session], [true, 'takeover', s.id])
  assert.equal(code.destructive!(p), true)
  assert.match(code.summary!(p, undefined as never), /Let Other take part in coding session/)
  for (const f of [{ decide: true, tainted: false }, { decide: true, tainted: true }, { decide: false, tainted: false }]) {
    assert.deepEqual(gateDecision({ ...f, hit: false, outbound: false, destructive: true, hard: true, planned: false, blocked: false, policy: 'auto' }), { kind: 'gate', force: true })
  }
  for (const authorizedBy of ['standing', 'skip', 'auto', undefined]) assert.match(await code.run({ action: 'join', session: s.id }, { ...(x.tc(x.other) as object), authorizedBy } as never), /Not joined: .*approval card/)
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
  const out = await code.run({ action: 'join', session: s.id }, { ...(x.tc(x.other) as object), authorizedBy: 'approval' } as never)
  assert.match(out, /You now take part in "Owner task"/); assert.match(out, /owner goal/)
  assert.equal(visibleTo(x.ctx, x.other).length, 1)
  assert.equal(notices(x, x.other).length, 0, 'no brief notice: the Bot got the brief in the tool result')
  await assert.rejects(x.prepare(x.other, { action: 'join', session: s.id }), /Not joined/, 'already part of it')
})

t('join: before approval a Bot learns only titles and states; a Bot-started session of another Bot is nameable too, and several fits ask in words', async (x) => {
  put(x, { title: 'Alpha work', bots: [] }); put(x, { title: 'Alpha tests', bots: [x.agentId], prompt: 'SECRET GOAL' })
  const e = await x.prepare(x.other, { action: 'join', session: 'alpha' })
    .then(() => 'resolved', (err) => String(err))
  assert.match(e, /fits more than one session/)
  assert.doesNotMatch(e, /SECRET GOAL/)
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
})

t('participants hear when the worker ends: the home chat and every handed-to Bot get the notice', async (x) => {
  const s = put(x, { title: 'Ends', bots: [x.agentId, x.other], state: 'idle', live: false, phase: 'ready' })
  deliver(x.ctx, s, 'finished its turn')
  for (const id of [x.agentId, x.other]) assert.match(notices(x, id).join('\n'), /finished "Ends"/)
})

// ---- code_status wait ----
const put = (x: X, over: Partial<Rec>): Rec => { const r = newRec(x.agentId, x.repo, { phase: 'running', live: true, state: 'running', ...over }); sessions(x.ctx).put(r); return r }
const settle = (x: X, r: Rec, phase: Rec['phase']) => { sessions(x.ctx).put({ ...sessions(x.ctx).get(r.id)!, phase, live: false, state: 'idle' }) }

t('wait any: returns when one settles and shows its row; the others stay running', async (x) => {
  const a = put(x, { title: 'A' }), b = put(x, { title: 'B' })
  setTimeout(() => settle(x, a, 'ready'), 40)
  const out = await x.run(x.agentId, 'code_status', { wait: 'any', timeoutSec: 5 })
  assert.match(out, /^A session settled\./)
  assert.match(out, /ready: .*· A ·/)
  assert.match(out, /running: .*· B ·/)
  assert.equal(sessions(x.ctx).get(b.id)!.phase, 'running')
})

t('wait all: holds until every running session settles; needs_you and failed count', async (x) => {
  const a = put(x, { title: 'A' }), b = put(x, { title: 'B' })
  setTimeout(() => settle(x, a, 'needs_you'), 20)
  setTimeout(() => settle(x, b, 'failed'), 80)
  const t0 = Date.now()
  const out = await x.run(x.agentId, 'code_status', { wait: 'all', timeoutSec: 5 })
  assert.match(out, /^Every session settled\./)
  assert.ok(Date.now() - t0 >= 70)
  assert.match(out, /needs_you: /); assert.match(out, /failed: /)
})

t('wait: times out with what is still running; the timeout is capped; nothing running returns at once; a settled session is not waited on', async (x) => {
  put(x, { title: 'A' })
  assert.match(await x.run(x.agentId, 'code_status', { wait: 'all', timeoutSec: 0.05 }), /^Timed out after 1s; 1 still running\./)
  const quick = WAIT.maxSec
  WAIT.maxSec = 1
  try { assert.match(await x.run(x.agentId, 'code_status', { wait: 'any', timeoutSec: 9999 }), /^Timed out after 1s/) } finally { WAIT.maxSec = quick }
  for (const s of sessions(x.ctx).list()) settle(x, s, 'ready')
  assert.match(await x.run(x.agentId, 'code_status', { wait: 'any' }), /^Nothing is running/)
})

t('wait: scoped to the named session, read-only, taints the turn, and an owner message ends it early', async (x) => {
  const a = put(x, { title: 'Alpha' }), b = put(x, { title: 'Beta' })
  setTimeout(() => settle(x, b, 'ready'), 20)
  const turn = { tainted: false, sources: new Set<string>() }
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 60)
  const tctx = { ...(x.tc(x.agentId, turn) as object), steerSignal: ac.signal } as never
  const out = await codeTools.find((d) => d.name === 'code_status')!.run({ wait: 'any', session: 'Alpha' }, tctx)
  assert.match(out, /^The owner sent a message/)
  assert.match(out, /Alpha/); assert.doesNotMatch(out, /Beta/)
  assert.equal(turn.tainted, true)
  assert.ok(turn.sources.has('claude-code'))
  assert.equal(a.phase, 'running')
  await assert.rejects(x.run(x.agentId, 'code_status', { wait: 'sometime' }), /any or all/)
})

t('status row: owner-is-typing marker and a diff stat with the top changed files', async (x) => {
  put(x, { title: 'Stat', files: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], result: { filesChanged: 4, insertions: 12, deletions: 3 } as Rec['result'], ownerInputAt: env.now() })
  const out = await x.run(x.agentId, 'code_status', {})
  assert.match(out, /owner is typing in it/)
  assert.match(out, /4 files \+12\/-3: a\.ts, b\.ts, c\.ts, \.\.\./)
})

// ---- approvals follow the session ----
t('the chat card carries the ask whether or not the owner is typing in the session', async (x) => {
  const waiting = { kind: 'approval' as const, approvalId: 'a1', title: 'Run it', toolName: 'Bash', key: 'k', detail: '' }
  const s = newRec(x.agentId, x.repo, { waiting, state: 'waiting' })
  assert.ok(cardData(s, 'Repo').waiting)
  assert.deepEqual(cardData({ ...s, ownerInputAt: env.now() }, 'Repo').waiting, waiting)
})

// ---- routes ----
t('routes: send under /sessions/:id any time; shapes match the contract; steer interrupts, otherwise it queues', async (x) => {
  const s = await x.start()
  let r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'queue this' })
  assert.deepEqual(await r.json(), { ok: true, queued: true }) // no take first: 200 straight away
  r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'now', steer: true })
  assert.deepEqual(await r.json(), { ok: true, queued: false })
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.deepEqual(x.fakes[0]!.pushed.slice(1).map((m) => [(m.message as { content: string }).content, m.priority]), [['now', 'now']]) // 'queue this' is held until the turn ends, not pushed into it
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: '  ' })).status, 400)
  assert.equal((await x.http('/sessions/nope/send', 'POST', { text: 'x' })).status, 404)
})

t('routes: owner send to a closed session resumes it', async (x) => {
  const s = put(x, { title: 'Closed', live: false, state: 'idle', phase: 'ready' })
  const r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'carry on' })
  assert.equal(r.status, 200)
  assert.equal(x.fakes.length, 1)
  assert.equal(sessions(x.ctx).get(s.id)!.live, true)
})

// ---- review round 2 ----
t('wait: a live idle session counts as settled; the nothing-running branch taints the turn', async (x) => {
  const a = put(x, { title: 'Idle one', state: 'idle', live: true, phase: 'running' })
  const turn = { tainted: false, sources: new Set<string>() }
  const out = await codeTools.find((d) => d.name === 'code_status')!.run({ wait: 'all' }, x.tc(x.agentId, turn))
  assert.match(out, /^Nothing is running/)
  assert.equal(turn.tainted, true)
  const b = put(x, { title: 'Busy' })
  setTimeout(() => sessions(x.ctx).put({ ...sessions(x.ctx).get(b.id)!, state: 'idle' }), 30)
  assert.match(await x.run(x.agentId, 'code_status', { wait: 'any', timeoutSec: 5 }), /^A session settled/)
  assert.ok(a)
})

t('the chat card Approve and Deny need the approvalId of the ask the card showed', async (x) => {
  const s = put(x, { title: 'Ask', waiting: { kind: 'approval', approvalId: 'a1', title: 't', toolName: 'Bash', key: 'k', detail: '' } })
  const w = { body: { data: { sessionId: s.id } } } as never
  const acts = x.ctx.plugins.get('claude-code')!.widgets!['claude-code.session']!.actions!
  for (const a of ['approve', 'deny']) {
    await assert.rejects(acts[a]!.run!(x.ctx, w, {} as never, undefined as never), /asked for something else/)
    await assert.rejects(acts[a]!.run!(x.ctx, w, { approvalId: 'old' } as never, undefined as never), /asked for something else/)
  }
})

t('routes: a paired iPhone may send; another device token and a bad token may not', async (x) => {
  mintTestDevice(x.ctx, 'phone', 'Phone', 'ios')
  mintTestDevice(x.ctx, 'mac', 'Other Mac', 'darwin')
  const s = put(x, { title: 'R' })
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'hi' }, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'x' }, 'mac-tok')).status, 403)
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'x' }, 'nope')).status, 401)
})
