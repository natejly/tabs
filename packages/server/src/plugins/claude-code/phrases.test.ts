import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Entry } from '@boathouse/protocol'
import { LEGACY_PLUGINS } from '../builtin.js'
import { runWidgetAction } from '../core/widgets.js'
import { FakeClaude, makeCtx, text, toolUse, waitFor } from '../../testutil.js'
import { fakeCodex, installFake, init, Gate } from './fakesdk.js'
import { mem } from './memory.js'
import { stop } from './runner.js'
import { DEFAULT_CONFIG, saveConfig, sessions } from './store.js'

// The owner's phrases, with the scripted fake model calling the tools as a real one would (real-model behaviour is untested). Everything else is the real loop, tool pipeline, approval gate and runner on a fake SDK.
const git = (cwd: string, ...a: string[]): void => void execFileSync('git', a, { cwd })
const mk = (name: string): string => {
  const d = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-ph-'))), name)
  fs.mkdirSync(d)
  git(d, 'init', '-q', '-b', 'main'); git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  return d
}
const hold = (): never[] => [[init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]] as never

async function world(fn: (w: { ctx: ReturnType<typeof makeCtx>['ctx']; id: string; repos: Record<string, string>; fakes: ReturnType<typeof installFake>['fakes']; say(phrase: string, calls: [string, Record<string, unknown>][]): Promise<{ out: string[]; cards: Entry[]; approvals: Entry[] }> }) => Promise<void>): Promise<void> {
  const claude = new FakeClaude([])
  const { ctx, cleanup } = makeCtx(claude)
  const repos = { 'login-app': mk('login-app'), 'web-app': mk('web-app'), 'web-api': mk('web-api') }
  const fake = installFake(hold())
  const orig = mem.level
  mem.level = () => 50
  try {
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: Object.entries(repos).map(([label, p]) => ({ id: label, label, path: p, base: 'main' })) })
    const main = ctx.agents.ensureMain()
    ctx.agents.update(main.id, { plugins: [...LEGACY_PLUGINS, 'claude-code'], approvalModes: { writes: 'always-allow' } })
    let n = 0
    await fn({
      ctx, id: main.id, repos, fakes: fake.fakes,
      async say(phrase, calls) {
        const k = n++
        // keyed on the prompt, not the call order: side calls (titles) must not eat the script
        const lastText = (req: { messages: { role: string; content: unknown }[] }): { tool: boolean; said: string } => { const m = req.messages[req.messages.length - 1]!; const c = typeof m.content === 'string' ? m.content : (m.content as { type: string; text?: string }[]); return { tool: Array.isArray(c) && c.some((b) => b.type === 'tool_result'), said: typeof c === 'string' ? c : c.map((b) => b.text ?? '').join(' ') } }
        claude.script = Array.from({ length: 60 }, () => (req: { messages: { role: string; content: unknown }[] }) => { const { tool, said } = lastText(req); return !tool && said.includes(phrase) ? [toolUse(`t${k}-0`, calls[0]![0], calls[0]![1])] : [text('ok')] })
        const before = ctx.tx.page(main.id).length
        await ctx.loop.sendPrompt({ agentId: main.id, messageId: `m${k}`, text: phrase })
        const pending = (): Entry[] => ctx.tx.page(main.id).slice(before).filter((e: Entry) => e.body.kind === 'approval' && (e.body as { status?: string }).status === 'pending')
        await Promise.race([ctx.loop.idle(main.id), waitFor(() => pending().length > 0, 15_000)]) // a card waits for the owner: stop there
        const fresh = ctx.tx.page(main.id).slice(before)
        const call = fresh.filter((e: Entry) => e.body.kind === 'tool_call').map((e: Entry) => String((e.body as { output?: string }).output ?? ''))
        return { out: call, cards: fresh.filter((e: Entry) => e.body.kind === 'widget' && (e.body as { type?: string }).type === 'claude-code.allow_repo'), approvals: fresh.filter((e: Entry) => e.body.kind === 'approval' && (e.body as { status?: string }).status === 'pending') }
      },
    })
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); mem.level = orig; cleanup()
    for (const p of Object.values(repos)) fs.rmSync(path.dirname(p), { recursive: true, force: true })
  }
}

test('a. "fix the failing test in login-app": starts, zero cards of any kind, in its own worktree off the repo (a Bot never edits the owner\'s checkout)', () => world(async (w) => {
  const r = await w.say('fix the failing test in login-app', [['code', { action: 'start', repo: 'login-app', prompt: 'Fix the failing test.', title: 'Fix failing test' }]])
  assert.match(r.out[0]!, /^Started session/)
  assert.deepEqual([r.cards.length, r.approvals.length], [0, 0])
  const s = sessions(w.ctx).list()[0]!
  // Bot-started sessions default to a fresh worktree since 0e0a17752 (security review); only owner-started ones may use the checkout itself.
  assert.deepEqual([s.repoId, s.engine, s.cwd.includes('/worktrees/'), !!s.madeWt, s.cwd !== w.repos['login-app']], ['login-app', undefined, true, true, true])
}))

test('b. "use codex": the engine word picks Codex for this session only; the Bot setting is untouched', async (t) => { t.after(fakeCodex()); await world(async (w) => {
  const r = await w.say('use codex to add a dark mode toggle, go hard', [['code', { action: 'start', repo: 'login-app', prompt: 'Add a dark mode toggle.', title: 'Dark mode', engine: 'codex', effort: 'go hard' }]])
  assert.match(r.out[0]!, /^Started session .* on Codex\. Codex has no effort setting/)
  assert.equal(r.approvals.length, 0)
  assert.equal(sessions(w.ctx).list()[0]!.engine, 'codex')
  assert.equal(w.ctx.agents.get(w.id)!.codingEngine, undefined)
}) })

test('b2. "use codex" with no Codex on this computer: nothing starts, no card, and the Bot is told how to install it and to ask before using Claude Code', async (t) => { t.after(fakeCodex({ missing: true })); await world(async (w) => {
  const r = await w.say('use codex to add a dark mode toggle', [['code', { action: 'start', repo: 'login-app', prompt: 'Add a dark mode toggle.', title: 'Dark mode', engine: 'codex' }]])
  assert.equal(r.out[0], 'Not started: Codex is not installed. Install it with `brew install codex` (or `npm i -g @openai/codex`), then run `codex login` in Terminal. Ask the owner whether to use Claude Code instead.')
  assert.deepEqual([r.cards.length, r.approvals.length, sessions(w.ctx).list().length], [0, 0, 0])
}) })

test('c. a new folder is one Allow card; Allow starts it; nothing before', () => world(async (w) => {
  const fresh = mk('brand-new')
  try {
    const r = await w.say(`start on ${fresh}`, [['code', { action: 'start', repo: fresh, prompt: 'Scaffold it.', title: 'Scaffold' }]])
    assert.match(r.out[0]!, /Allow card for brand-new/)
    assert.deepEqual([r.cards.length, r.approvals.length, sessions(w.ctx).list().length], [1, 0, 0])
    await runWidgetAction(w.ctx, r.cards[0]!.entryId, 'allow', {}, { kind: 'owner' })
    await waitFor(() => sessions(w.ctx).list().length === 1)
    assert.equal(sessions(w.ctx).list()[0]!.title, 'Scaffold')
  } finally { fs.rmSync(path.dirname(fresh), { recursive: true, force: true }) }
}))

test('d/e/f/g. one running session: follow-up, status, finish and stop need no id and no extra card', () => world(async (w) => {
  await w.say('fix the failing test in login-app', [['code', { action: 'start', repo: 'login-app', prompt: 'Fix it.', title: 'Fix failing test' }]])
  const m = await w.say('also run the tests', [['code', { action: 'message', prompt: 'Also run the tests.' }]])
  assert.match(m.out[0]!, /^Sent to "Fix failing test"/)
  await waitFor(() => w.fakes[0]!.pushed.length === 2)
  assert.equal(w.fakes[0]!.pushed[1]!.message.content, '[Bot Tabby] Also run the tests.')
  assert.equal(m.approvals.length, 0)
  const e = await w.say('how is it going?', [['code_status', {}]])
  assert.match(e.out[0]!, /Fix failing test · running/)
  const f = await w.say('looks good, ship it', [['code', { action: 'finish' }]])
  // The status read just before made the chat tainted (worker text is untrusted), so the existing taint gate cards this one call; it is not new.
  assert.equal(f.approvals.length, 1)
  w.ctx.approvals.resolve(((f.approvals[0]!.body as unknown) as { approvalId: string }).approvalId, 'allow-once')
  await w.ctx.loop.idle(w.id)
  await waitFor(() => w.fakes[0]!.pushed.length === 3)
  assert.match(String(w.fakes[0]!.pushed[2]!.message.content), /^\[Bot Tabby\] The owner says to ship it\. Work only on branch /)
  const s = await w.say('stop it', [['code', { action: 'stop' }]])
  assert.match(s.out[0]!, /Ended "Fix failing test"/) // stop is never carded
  assert.equal(s.approvals.length, 0)
  assert.equal(sessions(w.ctx).list()[0]!.state, 'stopped')
}))

test('h. "use opus, think harder": model and effort reach the session', () => world(async (w) => {
  await w.say('make it faster, use opus and think harder', [['code', { action: 'start', repo: 'login-app', prompt: 'Make it faster.', title: 'Faster', model: 'opus', effort: 'think harder' }]])
  assert.equal(sessions(w.ctx).list()[0]!.effort, 'high')
  await waitFor(() => w.fakes.length === 1)
  assert.deepEqual([w.fakes[0]!.options.model, (w.fakes[0]!.options as { effort?: string }).effort], ['opus', 'high'])
}))

test('i. two repos fit "web": no card, no session; the Bot is told to ask in words', () => world(async (w) => {
  const r = await w.say('fix the bug in web', [['code', { action: 'start', repo: 'web', prompt: 'Fix the bug.', title: 'Web bug' }]])
  assert.match(r.out[0]!, /more than one repo: web-app, web-api.*Ask the owner which one/)
  assert.deepEqual([r.cards.length, r.approvals.length, sessions(w.ctx).list().length], [0, 0, 0])
}))
