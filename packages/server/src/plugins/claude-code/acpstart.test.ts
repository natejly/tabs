// The #1046 start card: a Bot-started session on an engine that cannot make its agent ask first always raises one owner card, in every mode, through the real loop.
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
import { stop } from './runner.js'
import { registerEngine } from './engines.js'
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

const opts = { skip: gitOk ? false : 'git is not installed' }
const code = () => codeTools.find((d) => d.name === 'code')!

// An engine whose agent decides what it asks (stubbed as codex), never started.
registerEngine({ id: 'codex', hint: '', enforcesAsk: false, admit: () => undefined, query: (() => { throw new Error('the agent is not run in this test') }) as never, isProcess: () => false })

const MODES: [string, Record<string, unknown>, { initiator?: 'user' | 'routine'; inheritSources?: string[] }][] = [
  ['default modes', {}, {}],
  ['writes needs-approval', { approvalModes: { writes: 'needs-approval' } }, {}],
  ['writes always-allow (a standing grant)', { approvalModes: { writes: 'always-allow', host_shell: 'always-allow' } }, {}],
  ['Skip permissions', { skipPermissions: true }, {}],
  ['Act on its own', { autonomy: 'high' }, {}],
  ['Skip + Act on its own', { skipPermissions: true, autonomy: 'high' }, {}],
  ['tainted turn', { autonomy: 'high' }, { inheritSources: ['web'] }],
]
for (const [label, agent, o] of MODES) {
  test(`start card (${label}): through the loop a Bot cannot start an other-agent session without one owner card that names the limit`, opts, () => world(async (w) => {
    const r = await w.say('use the other agent', ['code', { action: 'start', repo: 'r1', prompt: 'add a test', engine: 'codex', worktree: 'none' }], o)
    if (agent.skipPermissions) { // Skip waives the card; the start itself is not refused for want of one
      assert.equal(r.approvals.length, 0, 'no card under Skip')
      assert.doesNotMatch(r.out.join('\n'), /approval card/)
      return
    }
    assert.equal(sessions(w.ctx).list().length, 0, `no session before the card is answered (out: ${r.out.join(' | ')})`)
    assert.equal(r.approvals.length, 1, 'exactly one card is waiting')
    const card = JSON.stringify(r.approvals[0]!.body)
    assert.match(card, /decides what it asks before running commands or editing; Tabs can't stop them beforehand/)
  }, agent))
}

test('start card: approving it starts the session on the other-agent engine', opts, () => world(async (w) => {
  const r = await w.say('use codex', ['code', { action: 'start', repo: 'r1', prompt: 'add a test', engine: 'codex', worktree: 'none' }])
  assert.equal(r.approvals.length, 1)
  assert.match(JSON.stringify(r.approvals[0]!.body), /Codex decides what it asks/) // the agent's own name
  w.ctx.approvals.resolve((r.approvals[0]!.body as unknown as { approvalId: string }).approvalId, 'allow-once')
  await waitFor(() => sessions(w.ctx).list().some((s) => s.engine === 'codex'))
}))

test('start card: run itself refuses a start on such an engine unless the loop says a card was approved', opts, () => world(async (w) => {
  const tc = (authorizedBy?: string) => ({ ctx: w.ctx, source: 'user', signal: new AbortController().signal, widget: () => {}, t: { agent: w.ctx.agents.get(w.id)!, tAgentId: w.id, tSessionId: w.ctx.agents.get(w.id)!.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' }, authorizedBy } as never)
  for (const a of ['standing', 'skip', 'auto', undefined]) assert.match(await code().run({ action: 'start', repo: 'r1', prompt: 'x', engine: 'codex', worktree: 'none' }, tc(a)), /Not started: .*decides what it asks.*approval card/)
  assert.equal(sessions(w.ctx).list().length, 0)
}))

test('start card: the model cannot supply or strip the class, and other engines are unchanged (no card forced)', opts, () => world(async (w) => {
  const tc = { ctx: w.ctx, source: 'user', signal: new AbortController().signal, widget: () => {}, t: { agent: w.ctx.agents.get(w.id)!, tAgentId: w.id, tSessionId: w.ctx.agents.get(w.id)!.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' } } as never
  const p = await code().prepare!({ action: 'start', repo: 'r1', prompt: 'x', engine: 'codex', worktree: 'none', _agentDecides: false }, tc)
  assert.equal(p._agentDecides, true)
  const q = await code().prepare!({ action: 'start', repo: 'r1', prompt: 'x', engine: 'claude', worktree: 'none', _agentDecides: true }, tc)
  assert.equal(code().destructive!({ ...q, _agentDecides: undefined }), false)
}))
