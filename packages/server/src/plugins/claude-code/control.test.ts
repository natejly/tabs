import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { controlOf, type CodeControlChanged } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { gateDecision } from '../../toolpipeline.js'
import { FakeClaude, makeCtx, waitFor, mintTestDevice } from '../../testutil.js'
import { Gate, init, installFake, newRec } from './fakesdk.js'
import { botGive, botTake, ownerGive, ownerHolds, ownerTake, refusalFor, releaseOnEnd, visibleTo } from './control.js'
import { mem } from './memory.js'
import { stop } from './runner.js'
import { cardData, config, DEFAULT_CONFIG, MAX_SESSIONS, saveConfig, sessions, type Rec } from './store.js'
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
  ctx: Ctx; repo: string; agentId: string; other: string; fakes: ReturnType<typeof installFake>['fakes']; events: CodeControlChanged[]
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
    const events: CodeControlChanged[] = []
    ctx.hub.subscribe((ch, p) => { if (ch === 'codecontrol') events.push(p as CodeControlChanged) })
    const app = createApp(ctx, 'tok')
    const tc = (id: string, turn?: { tainted: boolean; sources: Set<string> }) => ({ ctx, source: 'user', signal: new AbortController().signal, widget: () => assert.fail('no card is raised'), t: { agent: ctx.agents.get(id)!, tAgentId: id, tSessionId: ctx.agents.get(id)!.currentSessionId, mSessionId: 's' }, turn: turn ?? { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } }) as never
    const def = (tool: string) => ctx.plugins.get('claude-code')!.tools.find((d) => d.name === tool)!
    const x: X = {
      ctx, repo, agentId, other, fakes: fake.fakes, events, tc,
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

// ---- control.ts: the rules ----
t('holder transitions: legacy record = the Bot; owner take, give, Bot take, Bot give; events carry previous and who', async (x) => {
  const s = newRec(x.agentId, x.repo); sessions(x.ctx).put(s)
  assert.deepEqual([controlOf(s).holder, controlOf(s).botId], ['bot', x.agentId])
  assert.equal(refusalFor(x.ctx, s, x.agentId), undefined)
  assert.equal(ownerTake(x.ctx, s).holder, 'owner')
  assert.equal(ownerHolds(sessions(x.ctx).get(s.id)!), true) // persisted
  const again = x.events.length
  ownerTake(x.ctx, s)
  assert.equal(x.events.length, again, 'taking what you hold is not a change')
  assert.equal(ownerGive(x.ctx, s).botId, x.agentId, 'default: the Bot that started it')
  assert.equal(ownerGive(x.ctx, s, x.other).botId, x.other)
  assert.throws(() => ownerGive(x.ctx, s, 'nobody'), /No such Bot/)
  botGive(x.ctx, s)
  assert.equal(controlOf(sessions(x.ctx).get(s.id)!).holder, 'owner')
  botTake(x.ctx, s, x.agentId)
  assert.deepEqual(x.events.map((e) => [e.control.holder, e.previous.holder, e.by, e.sessionId]), [['owner', 'bot', 'owner', s.id], ['bot', 'owner', 'owner', s.id], ['bot', 'bot', 'owner', s.id], ['owner', 'bot', 'bot', s.id], ['bot', 'owner', 'bot', s.id]])
  assert.equal(x.events[0]!.state, 'queued')
})

t('the owner holding refuses a Bot in plain words and names the control', async (x) => {
  const s = newRec(x.agentId, x.repo); sessions(x.ctx).put(s)
  ownerTake(x.ctx, s)
  const r = refusalFor(x.ctx, sessions(x.ctx).get(s.id)!, x.agentId)!
  assert.match(r.error, /You are not driving/)
  assert.match(r.error, /owner took it over/)
  assert.equal(r.control.holder, 'owner')
})

t('visibleTo: a session handed to another Bot is visible to it as well as to the starter', async (x) => {
  const s = newRec(x.agentId, x.repo); sessions(x.ctx).put(s)
  assert.deepEqual(visibleTo(x.ctx, x.other), [])
  ownerGive(x.ctx, s, x.other)
  assert.equal(visibleTo(x.ctx, x.other).length, 1)
  assert.equal(visibleTo(x.ctx, x.agentId).length, 1)
})

t('stop ends the hold: the record goes back to the starting Bot and the event says system', async (x) => {
  const s = await x.start()
  ownerTake(x.ctx, s)
  await stop(x.ctx, s.id)
  const after = sessions(x.ctx).get(s.id)!
  assert.equal(after.control, undefined)
  assert.equal(controlOf(after).holder, 'bot')
  assert.deepEqual(x.events.map((e) => [e.control.holder, e.by]), [['owner', 'owner'], ['bot', 'system']])
})

t('releaseOnEnd without a stored hold does nothing', async (x) => {
  const s = newRec(x.agentId, x.repo)
  releaseOnEnd(x.ctx, s, 'stopped')
  assert.equal(x.events.length, 0)
})

// ---- tools ----
t('while the owner holds it: message, finish and stop from a Bot are refused with no card, by prepare and by run', async (x) => {
  const s = await x.start()
  ownerTake(x.ctx, s)
  for (const input of [{ action: 'message', prompt: 'hi', session: s.id }, { action: 'finish', session: s.id }, { action: 'stop', session: s.id }]) {
    await assert.rejects(x.prepare(x.agentId, input), /You are not driving/)
    await assert.rejects(x.run(x.agentId, 'code', input), /You are not driving/)
  }
  assert.equal(x.fakes[0]!.pushed.length, 1, 'only the first brief reached the worker')
  assert.equal(sessions(x.ctx).get(s.id)!.live, true, 'not stopped')
})

t('take: an owner-held session gets the takeover class (destructive, writes surface, never waived); a Bot-held one needs no card; the model cannot supply the class', async (x) => {
  const s = await x.start()
  const code = x.ctx.plugins.get('claude-code')!.tools.find((d) => d.name === 'code')!
  await assert.rejects(x.prepare(x.agentId, { action: 'take', session: s.id }), /already drive/, 'a no-op take is refused before any card')
  const forged = await x.prepare(x.agentId, { action: 'message', prompt: 'hi', session: s.id, _sensitive: 'send', _takeover: true })
  assert.equal('_sensitive' in forged || '_takeover' in forged, false, 'Bot-held: the forged class is stripped')
  assert.equal(!!code.destructive!(forged), false)
  assert.equal((code.surface as (i: Record<string, unknown>) => string | undefined)(forged), 'writes', 'the surface comes from the action alone')
  ownerTake(x.ctx, s)
  const p = await x.prepare(x.agentId, { action: 'take', session: s.id })
  assert.deepEqual([p._takeover, p._sensitive], [true, 'takeover'], 'the Skip floor rides on _sensitive')
  assert.equal(code.destructive!(p), true)
  assert.equal((code.surface as (i: Record<string, unknown>) => string | undefined)(p), 'writes')
  assert.match(code.summary!(p, undefined as never), /Take over coding session/)
  // Skip permissions / Act on its own = decide:true; a tainted turn = tainted:true. Neither removes the card.
  for (const f of [{ decide: true, tainted: false }, { decide: true, tainted: true }, { decide: false, tainted: false }]) {
    assert.deepEqual(gateDecision({ ...f, hit: false, outbound: false, destructive: true, hard: true, planned: false, blocked: false, policy: 'auto' }), { kind: 'gate', force: true })
  }
  assert.equal(code.taintGate!(p), false)
})

t('take run: refused without the approved class when the owner holds; with it the Bot drives; its own session is a no-op; give hands it to the owner', async (x) => {
  const s = await x.start()
  assert.match(await x.run(x.agentId, 'code', { action: 'take', session: s.id }), /already drive/)
  assert.match(await x.run(x.agentId, 'code', { action: 'give', session: s.id }), /Gave/)
  assert.equal(ownerHolds(sessions(x.ctx).get(s.id)!), true)
  assert.match(await x.run(x.agentId, 'code', { action: 'give', session: s.id }), /not driving/)
  assert.match(await x.run(x.agentId, 'code', { action: 'take', session: s.id }), /Not taken: .*approval card/)
  assert.equal(ownerHolds(sessions(x.ctx).get(s.id)!), true)
  assert.match(await (x.ctx.plugins.get('claude-code')!.tools.find((d) => d.name === 'code')!).run({ action: 'take', session: s.id }, { ...(x.tc(x.agentId) as object), authorizedBy: 'approval' } as never), /You drive/)
  const c = controlOf(sessions(x.ctx).get(s.id)!)
  assert.deepEqual([c.holder, c.botId], ['bot', x.agentId])
  assert.match(await x.run(x.agentId, 'code', { action: 'message', session: s.id, prompt: 'carry on' }), /Sent to/)
})

t('the code tool and status expose the new enum values, wait and timeout', async (x) => {
  const [code, status] = ['code', 'code_status'].map((n) => x.ctx.plugins.get('claude-code')!.tools.find((d) => d.name === n)!)
  assert.deepEqual((code.properties.action as { enum: string[] }).enum, ['start', 'message', 'finish', 'stop', 'take', 'give', 'import'])
  assert.deepEqual((status.properties.wait as { enum: string[] }).enum, ['any', 'all'])
  assert.equal(status.readOnly, true)
  assert.equal(status.poll, true)
  assert.ok(x.ctx.plugins.get('claude-code')!.untrusted!.includes('code_status'))
  assert.equal(MAX_SESSIONS, 4)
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

t('status row: owner drives marker and a diff stat with the top changed files', async (x) => {
  put(x, { title: 'Stat', files: ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'], result: { filesChanged: 4, insertions: 12, deletions: 3 } as Rec['result'], control: { holder: 'owner', since: 1 } })
  const out = await x.run(x.agentId, 'code_status', {})
  assert.match(out, /owner drives/)
  assert.match(out, /4 files \+12\/-3: a\.ts, b\.ts, c\.ts, \.\.\./)
})

// ---- approvals follow the session ----
t('the chat card carries the ask whoever holds the session (nothing else can answer it yet)', async (x) => {
  const waiting = { kind: 'approval' as const, approvalId: 'a1', title: 'Run it', toolName: 'Bash', key: 'k', detail: '' }
  const s = newRec(x.agentId, x.repo, { waiting, state: 'waiting' })
  assert.ok(cardData(s, 'Repo').waiting)
  assert.deepEqual(cardData({ ...s, control: { holder: 'owner', since: 1 } }, 'Repo').waiting, waiting)
})

// ---- routes ----
t('routes: take, give and send under /sessions/:id; shapes match the contract; send is 409 unless the owner holds', async (x) => {
  const s = await x.start()
  let r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'hi' })
  assert.equal(r.status, 409)
  const refusal = await r.json() as { error: string; control: { holder: string } }
  assert.match(refusal.error, /Take control first/); assert.equal(refusal.control.holder, 'bot')
  r = await x.http(`/sessions/${s.id}/take`, 'POST')
  assert.equal(r.status, 200)
  const taken = await r.json() as { control: { holder: string; since: number } }
  assert.equal(taken.control.holder, 'owner'); assert.equal(typeof taken.control.since, 'number')
  assert.equal(((await (await x.http(`/sessions/${s.id}`)).json()) as { control: { holder: string } }).control.holder, 'owner')
  r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'queue this' })
  assert.deepEqual(await r.json(), { ok: true, queued: true })
  r = await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'now', steer: true })
  assert.deepEqual(await r.json(), { ok: true, queued: false })
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.deepEqual(x.fakes[0]!.pushed.slice(1).map((m) => [(m.message as { content: string }).content, m.priority]), [['now', 'now']]) // 'queue this' is held until the turn ends, not pushed into it
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: '  ' })).status, 400)
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', { botId: 'nobody' })).status, 404)
  r = await x.http(`/sessions/${s.id}/give`, 'POST', {})
  assert.deepEqual(((await r.json()) as { control: { holder: string; botId: string } }).control.botId, x.agentId)
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'x' })).status, 409)
  assert.equal((await x.http('/sessions/nope/take', 'POST')).status, 404)
  assert.deepEqual(x.events.map((e) => [e.control.holder, e.by]), [['owner', 'owner'], ['bot', 'owner']])
})

t('routes: owner send to a closed session it holds resumes it', async (x) => {
  const s = put(x, { title: 'Closed', live: false, state: 'idle', phase: 'ready', control: { holder: 'owner', since: 1 } })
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

t('a crash while the owner drives posts a plain chat line; a plain Stop does not', async (x) => {
  const s = put(x, { title: 'Crashy', control: { holder: 'owner', since: 1 } })
  const notices = () => x.ctx.tx.page(x.agentId).filter((e) => e.body.kind === 'notice').map((e) => (e.body as { text: string }).text)
  releaseOnEnd(x.ctx, sessions(x.ctx).get(s.id)!, 'stopped')
  assert.deepEqual(notices(), [])
  const s2 = put(x, { title: 'Crashy two', control: { holder: 'owner', since: 1 } })
  releaseOnEnd(x.ctx, sessions(x.ctx).get(s2.id)!, 'failed')
  assert.match(notices().join('\n'), /"Crashy two" failed while you were driving it, so control went back/)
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

t('routes: a phone may hand a session back only to its starting Bot or one the owner already gave it to', async (x) => {
  mintTestDevice(x.ctx, 'phone', 'Phone', 'ios')
  const other = x.ctx.agents.create({ name: 'Other' })
  const third = x.ctx.agents.create({ name: 'Third' })
  const s = put(x, { title: 'G' })
  assert.equal((await x.http(`/sessions/${s.id}/take`, 'POST', undefined, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', { botId: other.id }, 'phone-tok')).status, 403) // some other Bot
  assert.equal(controlOf(sessions(x.ctx).get(s.id)!).holder, 'owner')
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', { botId: s.agentId }, 'phone-tok')).status, 200) // the starter
  // the owner hands it to `other` on the Mac; later a phone may hand it back to `other`, still not to `third`
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', { botId: other.id })).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/take`, 'POST', undefined, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', { botId: third.id }, 'phone-tok')).status, 403)
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', { botId: other.id }, 'phone-tok')).status, 200)
})

t('routes: a paired iPhone may take, give and send; another device token and a bad token may not', async (x) => {
  mintTestDevice(x.ctx, 'phone', 'Phone', 'ios')
  mintTestDevice(x.ctx, 'mac', 'Other Mac', 'darwin')
  const s = put(x, { title: 'R' })
  assert.equal((await x.http(`/sessions/${s.id}/take`, 'POST', undefined, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/send`, 'POST', { text: 'hi' }, 'phone-tok')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}/give`, 'POST', {}, 'phone-tok')).status, 200)
  for (const p of ['take', 'give', 'send']) assert.equal((await x.http(`/sessions/${s.id}/${p}`, 'POST', { text: 'x' }, 'mac-tok')).status, 403, p)
  assert.equal((await x.http(`/sessions/${s.id}/take`, 'POST', undefined, 'nope')).status, 401)
})
