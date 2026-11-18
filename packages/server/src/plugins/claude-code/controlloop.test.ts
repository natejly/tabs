// Regression tests from the #1043 red team: each probe was an exploit; every assertion here is inverted, so the exploit must fail.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { getEventListeners } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { controlOf, type Entry } from '@boathouse/protocol'
import { LEGACY_PLUGINS } from '../builtin.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { storeKey } from '../../providers/keys.js'
import { Gate, init, installFake, newRec } from './fakesdk.js'
import { mem } from './memory.js'
import { stop } from './runner.js'
import { ownerGive, ownerTake } from './control.js'
import { DEFAULT_CONFIG, saveConfig, sessions } from './store.js'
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
    storeKey(ctx, 'anthropic', 'sk-ant-test-1234')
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

// RT1: a Bot's `take` of an owner-held session must raise the takeover card through the real loop, in every mode.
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
  test(`RT1 (${label}): through the loop a Bot cannot take an owner-held session without an approved card`, opts, () => world(async (w) => {
    const { s } = await startDirect(w.ctx, w.id, 'b-1')
    ownerTake(w.ctx, s!)
    const r = await w.say('grab it back', ['code', { action: 'take', session: s!.id }], o)
    assert.equal(controlOf(sessions(w.ctx).get(s!.id)!).holder, 'owner', `still the owner's (out: ${r.out.join(' | ')})`)
    if (o.initiator !== 'routine') assert.equal(r.approvals.length, 1, 'exactly one takeover card is waiting')
    assert.doesNotMatch(r.out.join('\n'), /You drive/)
  }, agent))
}

test('RT1b: approving the takeover card hands the session to the Bot', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-1b')
  ownerTake(w.ctx, s!)
  const r = await w.say('grab it back', ['code', { action: 'take', session: s!.id }])
  assert.equal(r.approvals.length, 1)
  w.ctx.approvals.resolve((r.approvals[0]!.body as unknown as { approvalId: string }).approvalId, 'allow-once')
  await waitFor(() => controlOf(sessions(w.ctx).get(s!.id)!).holder === 'bot')
}), )

test('RT1c: run itself refuses an owner-held take unless the loop says a card was approved', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-1c')
  ownerTake(w.ctx, s!)
  for (const authorizedBy of ['standing', 'skip', 'auto', undefined]) assert.match(await code().run({ action: 'take', session: s!.id, _sensitive: 'takeover' }, tcOf(w.ctx, w.id, { authorizedBy })), /Not taken/)
  assert.equal(controlOf(sessions(w.ctx).get(s!.id)!).holder, 'owner')
  assert.match(await code().run({ action: 'take', session: s!.id }, tcOf(w.ctx, w.id, { authorizedBy: 'approval' })), /You drive/)
}))

test('RT2: with the session given to Bot B, starter A cannot message, finish, stop or take it without a card', opts, () => world(async (w) => {
  const b = w.ctx.agents.create({ name: 'B', emoji: 'b' }).id
  const { s, tc } = await startDirect(w.ctx, w.id, 'b-2')
  ownerGive(w.ctx, s!, b)
  for (const input of [{ action: 'message', session: s!.id, prompt: 'hi' }, { action: 'finish', session: s!.id }, { action: 'stop', session: s!.id }]) {
    await assert.rejects(code().prepare!(input, tc), /You are not driving.*drives it now/)
    await assert.rejects(code().run(input, tc), /You are not driving/)
  }
  const p = await code().prepare!({ action: 'take', session: s!.id }, tc)
  assert.equal(p._takeover, true, 'taking from a Bot the owner chose is an owner-held take: it gets the card')
  assert.match(await code().run(p, tc), /Not taken/)
  assert.equal(controlOf(sessions(w.ctx).get(s!.id)!).botId, b)
  assert.match(await code().run({ action: 'give', session: s!.id }, tc), /not driving/)
}))

test('RT3: a start on an owner-held worktree, or resuming its SDK id, is refused; a second live worker never appears', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-3')
  ownerTake(w.ctx, s!)
  sessions(w.ctx).put({ ...sessions(w.ctx).get(s!.id)!, sdkSessionId: '5b4c1a0e-0000-4000-8000-000000000001' })
  const tc = tcOf(w.ctx, w.id)
  await assert.rejects(code().prepare!({ action: 'start', repo: 'r1', prompt: 'x', worktree: s!.cwd }, tc), /already has a running session/)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', worktree: s!.cwd }, tc), /Not started/)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', worktree: 'none', resume: '5b4c1a0e-0000-4000-8000-000000000001' }, tc), /Not started/)
  assert.equal(sessions(w.ctx).list().filter((x) => x.cwd === s!.cwd && x.live).length, 1)
  ownerGive(w.ctx, s!) // handed back to its own Bot: still one live worker per folder, so a start is refused (use message)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', worktree: s!.cwd }, tc), /already has a running session.*use message/)
  await stop(w.ctx, s!.id) // ended: the Bot that drives it may reuse the folder
  assert.ok((await startDirect(w.ctx, w.id, 'ignored', { worktree: s!.cwd })).s)
}))

test('RT3b: resume with no worktree defaults to the repo checkout, exactly as create() does, so an owner-held checkout is protected', opts, () => world(async (w) => {
  const { s } = await startDirect(w.ctx, w.id, 'b-3b', { worktree: 'none' })
  ownerTake(w.ctx, s!)
  const tc = tcOf(w.ctx, w.id)
  const resume = '5b4c1a0e-0000-4000-8000-000000000002'
  await assert.rejects(code().prepare!({ action: 'start', repo: 'r1', prompt: 'x', resume }, tc), /Not started: that worktree/)
  await assert.rejects(code().run({ action: 'start', repo: 'r1', prompt: 'x', resume }, tc), /Not started: that worktree/)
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

test('take card names the real holder; a take of a session you already drive needs no card', opts, () => world(async (w) => {
  const b = w.ctx.agents.create({ name: 'Bee', emoji: 'b' }).id
  const { s, tc } = await startDirect(w.ctx, w.id, 'b-4')
  await assert.rejects(code().prepare!({ action: 'take', session: s!.id }, tc), /already drive/, 'no-op take: refused before any card')
  ownerGive(w.ctx, s!, b)
  const p1 = await code().prepare!({ action: 'take', session: s!.id }, tc)
  assert.equal(p1._takeover, true)
  assert.match(code().summary!(p1, undefined as never), /from Bee,/)
  ownerTake(w.ctx, s!)
  assert.match(code().summary!(await code().prepare!({ action: 'take', session: s!.id }, tc), undefined as never), /from the owner,/)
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
