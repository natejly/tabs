// Regression tests from the #1043 red team: each probe was an exploit; every assertion here is inverted, so the exploit must fail.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { getEventListeners } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { LEGACY_PLUGINS } from '../builtin.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { Gate, init, installFake, newRec } from './fakesdk.js'
import { mem } from './memory.js'
import { liveRec, ownerSend, stop } from './runner.js'
import { ask } from './prompts.js'
import { removeBot, visibleTo } from './control.js'
import { cardData, DEFAULT_CONFIG, saveConfig, sessions } from './store.js'
import { codeTools, WAIT } from './tools.js'

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })
type Ctx = ReturnType<typeof makeCtx>['ctx']
interface W { ctx: Ctx; claude: FakeClaude; id: string; repo: string; say(phrase: string, call: [string, Record<string, unknown>], o?: { initiator?: 'user' | 'routine'; inheritSources?: string[] }): Promise<{ out: string[]; approvals: Entry[] }> }

async function world(fn: (w: W) => Promise<void>, agent: Record<string, unknown> = {}): Promise<void> {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-rt-')))
  g(repo, 'init', '-q', '-b', 'main'); g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  const fake = installFake([[init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]])
  const orig = mem.level
  mem.level = () => 50
  try {
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'r1', path: repo, base: 'main' }] })
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'claude-code'], ...agent })
    let n = 0
    await fn({
      ctx, claude, id: main.id, repo,
      async say(phrase, call, o = {}) {
        const k = n++
        const last = (req: { messages: { role: string; content: unknown }[] }) => { const c = req.messages[req.messages.length - 1]!.content; return { tool: Array.isArray(c) && (c as { type: string }[]).some((b) => b.type === 'tool_result'), said: typeof c === 'string' ? c : (c as { text?: string }[]).map((b) => b.text ?? '').join(' ') } }
        claude.script = Array.from({ length: 60 }, () => (req: { messages: { role: string; content: unknown }[] }) => { const { tool, said } = last(req); return !tool && said.includes(phrase) ? [toolUse(`t${k}`, call[0], call[1])] : [text('ok')] })
        const before = ctx.tx.page(main.id).length
        await ctx.loop.sendPrompt({ agentId: main.id, messageId: `m${k}`, text: phrase, ...(o.initiator ? { initiator: o.initiator } : {}), ...(o.inheritSources ? { inheritSources: o.inheritSources } : {}) } as never)
        const pending = () => ctx.tx.page(main.id).slice(before).filter((e: Entry) => e.body.kind === 'approval' && (e.body as { status?: string }).status === 'pending')
        await Promise.race([ctx.loop.idle(main.id), waitFor(() => pending().length > 0, 15_000)])
        const fresh = ctx.tx.page(main.id).slice(before)
        return { out: fresh.filter((e: Entry) => e.body.kind === 'tool_call').map((e: Entry) => String((e.body as { output?: string }).output ?? '')), approvals: pending() }
      },
    })
  } finally {
    for (const e of ctx.tx.page(ctx.agents.ensureMain().id)) if (e.body.kind === 'approval' && (e.body as { status?: string }).status === 'pending') ctx.approvals.resolve((e.body as unknown as { approvalId: string }).approvalId, 'deny') // a waiting card would hold the turn, and the process, open
    await ctx.loop.idle(ctx.agents.ensureMain().id).catch(() => {})
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); mem.level = orig; cleanup(); fs.rmSync(repo, { recursive: true, force: true })
  }
}

const tcOf = (ctx: Ctx, agentId: string, over: object = {}) => ({ ctx, source: 'user', signal: new AbortController().signal, widget: () => {}, t: { agent: ctx.agents.get(agentId)!, tAgentId: agentId, tSessionId: ctx.agents.get(agentId)!.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, ...over }) as never
const code = () => codeTools.find((d) => d.name === 'code')!
const startDirect = async (ctx: Ctx, agentId: string, branch: string, extra: Record<string, unknown> = {}) => {
  const tc = tcOf(ctx, agentId)
  const out = await code().run({ action: 'start', repo: 'r1', prompt: 'x', branch, worktree: 'new', ...extra }, tc)
  return { out, s: /session (\S+)/.exec(out) ? sessions(ctx).get(/session (\S+)/.exec(out)![1]!)! : undefined, tc }
}
const opts = { skip: gitOk ? false : 'git is not installed' }

// RT1: a Bot's `stop` of a session the owner sent input to in the last 10 minutes must raise the card through the real loop, in every mode except the Bot's Skip, which approves it (audited).
const MODES: [string, Record<string, unknown>, { initiator?: 'user' | 'routine'; inheritSources?: string[] }][] = [
  ['default modes', {}, {}],
  ['writes needs-approval', { approvalModes: { writes: 'needs-approval' } }, {}],
  ['Skip permissions', { skipPermissions: true }, {}],
  ['Act on its own', { autonomy: 'high' }, {}],
  ['Skip + Act on its own', { skipPermissions: true, autonomy: 'high' }, {}],
  ['tainted turn', { autonomy: 'high' }, { inheritSources: ['web'] }],
  ['unattended routine run', { autonomy: 'high', skipPermissions: true }, { initiator: 'routine' }],
]
for (const [label, agent, o] of MODES) {
  test(`RT1 (${label}): through the loop a Bot's stop after recent owner input raises one card and does not stop the session`, opts, () => world(async (w) => {
    const { s } = await startDirect(w.ctx, w.id, 'b-1')
    await ownerSend(w.ctx, s!.id, 'I am working in here', false)
    const r = await w.say('stop it now', ['code', { action: 'stop', session: s!.id }], o)
    if (agent.skipPermissions) { // the Bot's Skip approves an override of an owner session (audited), so it stops with no card
      assert.equal(r.approvals.length, 0)
      await waitFor(() => !sessions(w.ctx).get(s!.id)!.live)
      assert.ok(w.ctx.audit.list({ agentId: w.id, limit: 200 }).some((x) => x.kind === 'approval_skipped'))
      return
    }
    assert.equal(sessions(w.ctx).get(s!.id)!.live, true, `still running (out: ${r.out.join(' | ')})`)
    if (o.initiator !== 'routine') assert.equal(r.approvals.length, 1, 'exactly one card is waiting')
    assert.doesNotMatch(r.out.join('\n'), /Ended/)
  }, agent))
}

test('RT1b: approving the stop card stops the session', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-1b')
  await ownerSend(w.ctx, s!.id, 'hello', false)
  const r = await w.say('stop it now', ['code', { action: 'stop', session: s!.id }])
  assert.equal(r.approvals.length, 1)
  w.ctx.approvals.resolve((r.approvals[0]!.body as unknown as { approvalId: string }).approvalId, 'allow-once')
  await waitFor(() => !sessions(w.ctx).get(s!.id)!.live)
}))

test('RT1c: with no owner input in the last 10 minutes a Bot stops its own session with no card', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-1c')
  const r = await w.say('stop it now', ['code', { action: 'stop', session: s!.id }])
  assert.equal(r.approvals.length, 0)
  await waitFor(() => !sessions(w.ctx).get(s!.id)!.live)
}))

test('RT1d: run itself refuses a stop after owner input unless the loop says a card was approved', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-1d')
  await ownerSend(w.ctx, s!.id, 'hello', false)
  for (const authorizedBy of ['standing', 'skip', 'auto', undefined]) assert.match(await code().run({ action: 'stop', session: s!.id, _sensitive: 'override', _ownerActive: true }, tcOf(w.ctx, w.id, { authorizedBy })), /Not ended/)
  assert.equal(sessions(w.ctx).get(s!.id)!.live, true)
  assert.match(await code().run({ action: 'stop', session: s!.id }, tcOf(w.ctx, w.id, { authorizedBy: 'approval' })), /Ended/)
}))

test('RT2: a Bot never answers its own session approvals: no tool path settles the ask; it shows on the chat card and the tab, and only the owner answers', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-2')
  const live = liveRec(w.ctx, s!.id)!
  const verdict = ask(w.ctx, live, 'Bash', { command: 'rm -rf build' }, new AbortController().signal)
  await waitFor(() => !!liveRec(w.ctx, s!.id)!.waiting?.approvalId)
  const ap = liveRec(w.ctx, s!.id)!.waiting!.approvalId!
  assert.ok(cardData(live, 'r1').waiting, 'the chat card carries the ask')
  assert.ok(w.ctx.gate.pendingCard(ap), 'and the tab reads the same entry')
  assert.deepEqual((code().properties.action as { enum: string[] }).enum, ['start', 'message', 'finish', 'end', 'stop', 'join', 'import'], 'no approve action exists')
  for (const [phrase, input] of [['say yes', { action: 'message', session: s!.id, prompt: 'yes, allow it', queue: true }], ['say yes now', { action: 'message', session: s!.id, prompt: 'allow-once approve' }]] as const) await w.say(phrase, ['code', { ...input }])
  assert.ok(w.ctx.gate.pendingCard(ap), 'the ask is still pending after the Bot talked to the session')
  assert.equal(liveRec(w.ctx, s!.id)!.waiting?.approvalId, ap)
  w.ctx.gate.settle(ap, 'deny') // the owner answers
  assert.equal((await verdict).behavior, 'deny')
}))

// RT5: a Bot asking to join a session it is not part of raises exactly one card through the real loop in every mode (the owner's own words in an owner turn included); approving it makes the Bot a participant.
for (const [label, agent, o] of MODES) {
  test(`RT5 (${label}): through the loop a join raises one card and adds nobody until it is approved`, opts, () => world(async (w) => {
    const { s } = await startDirect(w.ctx, w.id, 'b-5')
    removeBot(w.ctx, s!, w.id) // an owner-started session no Bot has joined
    assert.deepEqual(visibleTo(w.ctx, w.id), [])
    const r = await w.say('take over my coding session', ['code', { action: 'join', session: s!.id }], o)
    if (agent.skipPermissions) { // Skip waives the join card (the session is not one the owner is typing in)
      assert.equal(r.approvals.length, 0, 'no card under Skip')
      assert.equal(visibleTo(w.ctx, w.id).length, 1, `joined (out: ${r.out.join(' | ')})`)
      return
    }
    assert.deepEqual(visibleTo(w.ctx, w.id), [], `not joined (out: ${r.out.join(' | ')})`)
    if (o.initiator !== 'routine') assert.equal(r.approvals.length, 1, 'exactly one join card is waiting')
    assert.doesNotMatch(r.out.join('\n'), /You now take part/)
  }, agent))
}

test('RT5b: approving the join card makes the Bot a participant who can then message it', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-5b')
  removeBot(w.ctx, s!, w.id)
  const r = await w.say('take over my coding session', ['code', { action: 'join', session: s!.id }])
  assert.equal(r.approvals.length, 1)
  w.ctx.approvals.resolve((r.approvals[0]!.body as unknown as { approvalId: string }).approvalId, 'allow-once')
  await waitFor(() => visibleTo(w.ctx, w.id).length === 1)
  assert.match(await code().run({ action: 'message', session: s!.id, prompt: 'hello' }, tcOf(w.ctx, w.id)), /Sent to/)
}))

test('RT3: a start on a live worktree, or resuming its SDK id, is refused even while the owner is typing in it; a second live worker never appears', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-3')
  await ownerSend(w.ctx, s!.id, 'I am here', false)
  sessions(w.ctx).put({ ...sessions(w.ctx).get(s!.id)!, sdkSessionId: '5b4c1a0e-0000-4000-8000-000000000001' })
  const tc = tcOf(w.ctx, w.id)
  await assert.rejects(code().prepare!({ action: 'start', repo: 'r1', prompt: 'x', worktree: s!.cwd }, tc), /already has a running session/)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', worktree: s!.cwd }, tc), /Not started/)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', worktree: 'none', resume: '5b4c1a0e-0000-4000-8000-000000000001' }, tc), /Not started/)
  assert.equal(sessions(w.ctx).list().filter((x) => x.cwd === s!.cwd && x.live).length, 1)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', worktree: s!.cwd }, tc), /already has a running session.*use message/)
  await stop(w.ctx, s!.id) // ended: the folder may be reused
  assert.ok((await startDirect(w.ctx, w.id, 'ignored', { worktree: s!.cwd })).s)
}))

test('RT3b: resume with no worktree defaults to the repo checkout, exactly as create() does; a live SDK session is still protected', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-3b', { worktree: 'none' })
  const tc = tcOf(w.ctx, w.id)
  const resume = '5b4c1a0e-0000-4000-8000-000000000002'
  s!.sdkSessionId = resume; sessions(w.ctx).put(s!)
  await assert.rejects(code().prepare!({ action: 'start', repo: 'r1', prompt: 'x', resume }, tc), /Not started: that session/)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', resume }, tc), /Not started: that session/)
  assert.equal(sessions(w.ctx).list().filter((x) => x.live).length, 1)
}))

test('RT3c: two Bots starting on one worktree at once: exactly one wins', opts, () => world(async (w) => {
  const other = w.ctx.agents.create({ name: 'Two', emoji: 't' }).id
  w.ctx.agents.update(other, { plugins: [...LEGACY_PLUGINS, 'claude-code'] })
  const wt = path.join(w.repo, '.claude', 'worktrees', 'shared')
  g(w.repo, 'worktree', 'add', '-q', '-b', 'shared', wt)
  const go = (id: string) => code().run({ action: 'start', repo: 'r1', prompt: 'x', worktree: wt }, tcOf(w.ctx, id))
  const r = await Promise.allSettled([go(w.id), go(other), go(w.id)])
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1, JSON.stringify(r.map((x) => x.status)))
  assert.equal(sessions(w.ctx).list().filter((x) => x.cwd === fs.realpathSync(wt)).length, 1)
}))

test('RT4: wait ends on the owner message (steerSignal), shows a deadline as a deadline, and keeps one abort listener', opts, () => world(async (w) => {
  const r = newRec(w.id, w.repo, { phase: 'running', live: true, state: 'running', title: 'A' }); sessions(w.ctx).put(r)
  const pollMs = WAIT.pollMs; WAIT.pollMs = 5
  try {
    const status = codeTools.find((d) => d.name === 'code_status')!
    const ac = new AbortController(), steer = new AbortController()
    const tc = tcOf(w.ctx, w.id, { signal: ac.signal, steerSignal: steer.signal })
    setTimeout(() => steer.abort(), 30)
    let listeners = Infinity
    setTimeout(() => { listeners = getEventListeners(ac.signal, 'abort').length }, 15)
    const t0 = Date.now()
    const out = await status.run({ wait: 'any', timeoutSec: 5 }, tc)
    assert.match(out, /^The owner sent a message/)
    assert.ok(Date.now() - t0 < 4000, "ended on the message, not the 5 s timeout")
    assert.ok(listeners <= 1, `one listener for the whole wait, got ${listeners}`)
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0, 'removed at the end')
    const dl = new AbortController()
    setTimeout(() => dl.abort(), 20)
    const out2 = await status.run({ wait: 'any', timeoutSec: 5 }, tcOf(w.ctx, w.id, { signal: dl.signal, steerSignal: new AbortController().signal }))
    assert.match(out2, /^The call was cancelled or ran out of time/)
    assert.doesNotMatch(out2, /owner sent a message/)
  } finally { WAIT.pollMs = pollMs }
}))
