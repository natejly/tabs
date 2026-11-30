import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeEvent, CodeSession } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { appRows } from '../../apps.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { done, Gate, init, installFake, newRec, say } from './fakesdk.js'
import { mem } from './memory.js'
import { idle } from './merge.js'
import { runWidgetAction } from '../core/widgets.js'
import { create, liveRec, stop } from './runner.js'
import { codeTools } from './tools.js'
import { addEvent, config, DEFAULT_CONFIG, events, originOf, pub, saveConfig, sessions } from './store.js'

const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal',
  tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined),
}

let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' })

interface X {
  ctx: Ctx; repo: string; agentId: string; other: string; fakes: ReturnType<typeof installFake>['fakes']
  call(agentId: string, tool: string, input: Record<string, unknown>, o?: { signal?: AbortSignal; tainted?: boolean; turn?: { tainted: boolean; sources: Set<string> } }): Promise<string>
  http(p: string, method?: string, body?: unknown, token?: string): Promise<Response>
}
function t(name: string, scripts: () => Parameters<typeof installFake>[0], fn: (x: X) => Promise<void>): void {
  test(name, opts, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-repo-')))
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    storeKey(ctx, 'anthropic', 'sk-ant-test-1234')
    const fake = installFake(scripts())
    const orig = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    const other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id
    const app = createApp(ctx, 'tok')
    try {
      await fn({
        ctx, repo, agentId, other, fakes: fake.fakes,
        call: (id, tool, input, o) => ctx.plugins.get('claude-code')!.tools.find((x) => x.name === tool)!.run(input, { ctx, source: 'user', signal: o?.signal ?? new AbortController().signal, widget: (type: string, data: unknown, fallback: string) => ctx.tx.add(id, ctx.agents.get(id)!.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type, data, fallback, state: 'active' }).entryId, t: { agent: ctx.agents.get(id)!, tAgentId: id, tSessionId: ctx.agents.get(id)!.currentSessionId, mSessionId: 's' }, turn: o?.turn ?? { quiet: false, tainted: !!o?.tainted, sources: new Set<string>(), source: 'user' as const } } as never),
        http: async (p, method = 'GET', body, token = 'tok') => app.request(`/api/claude-code${p}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore()
      mem.level = orig
      cleanup()
      fs.rmSync(repo, { recursive: true, force: true })
    }
  })
}
const hold = () => [[init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]]
const idOf = (s: string) => /session (\S+)/.exec(s)![1]!

t('tool metadata: the state-changing tools are write tools', () => [], async (x) => {
  const tools = x.ctx.plugins.get('claude-code')!.tools
  assert.deepEqual(tools.map((d) => [d.name, !!d.write]), [['claude_code_start', true], ['claude_code_status', false], ['claude_code_steer', true], ['claude_code_interrupt', true], ['claude_code_control', true], ['claude_code_fork', true], ['claude_code_note', true], ['claude_code_wait', false], ['claude_code_resume', true], ['claude_code_logs', false], ['claude_code_stop', false], ['claude_code_merge', true]])
})

t('claude_code_start with worktree new creates the worktree and branch, starts the session and posts the card', hold, async (x) => {
  const out = await x.call(x.agentId, 'claude_code_start', { repo: 'Repo', prompt: 'Add a hello route\nwith tests', branch: 'hello-route' })
  const id = idOf(out)
  const wt = path.join(x.repo, '.claude', 'worktrees', 'hello-route')
  assert.ok(fs.existsSync(wt))
  assert.match(g(x.repo, 'branch', '--list', 'hello-route'), /hello-route/)
  assert.match(out, new RegExp(`in ${wt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} on branch hello-route`))
  const s = sessions(x.ctx).get(id)!
  assert.equal(s.cwd, wt)
  assert.equal(s.branch, 'hello-route')
  assert.equal(s.title, 'Add a hello route')
  assert.equal(s.agentId, x.agentId)
  assert.equal(s.source, 'user')
  assert.equal(s.origin, 'agent')
  assert.equal(s.state, 'running')
  assert.ok(s.cardId && x.ctx.tx.get(s.cardId))
  assert.equal(x.fakes[0]!.options.cwd, wt)
  assert.equal(x.ctx.tx.get(s.cardId!)!.agentId, x.agentId)
})

t('claude_code_start: an unapproved absolute git repo path is accepted; missing path and non-git dir are rejected', hold, async (x) => {
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-other-')))
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-plain-'))
  try {
    g(other, 'init', '-q', '-b', 'main')
    g(other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    const s = sessions(x.ctx).get(idOf(await x.call(x.agentId, 'claude_code_start', { repo: other, prompt: 'p', worktree: 'none' })))!
    assert.equal(s.cwd, other)
    await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: path.join(other, 'nope-missing'), prompt: 'p' }), /git repo/)
    await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: plain, prompt: 'p' }), /git repo/)
  } finally { fs.rmSync(other, { recursive: true, force: true }); fs.rmSync(plain, { recursive: true, force: true }) }
})

t('claude_code_start: none runs in the repo, an existing worktree path works, bad input is refused', hold, async (x) => {
  const a = await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'p', worktree: 'none' })
  assert.equal(sessions(x.ctx).get(idOf(a))!.cwd, x.repo)
  assert.equal(sessions(x.ctx).get(idOf(a))!.branch, 'main')
  g(x.repo, 'worktree', 'add', '-q', '-b', 'side', path.join(x.repo, '.claude', 'worktrees', 'side'))
  const b = await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'p', worktree: path.join(x.repo, '.claude', 'worktrees', 'side') })
  assert.equal(sessions(x.ctx).get(idOf(b))!.branch, 'side')
  await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'p', worktree: '/tmp' }), /not a worktree/)
  assert.match(await x.call(x.agentId, 'claude_code_start', { repo: 'nope', prompt: 'p' }), /Waiting for the owner/)
  await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'p', branch: '../evil' }), /Branch name/)
  await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: '  ' }), /prompt/)
})

t('a Bot sees only its own sessions; another Bot gets "No such session"', hold, async (x) => {
  const mine = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'mine', worktree: 'none' }))
  const theirs = idOf(await x.call(x.other, 'claude_code_start', { repo: 'r1', prompt: 'theirs', worktree: 'none' }))
  const list = await x.call(x.agentId, 'claude_code_status', {})
  assert.match(list, new RegExp(mine))
  assert.doesNotMatch(list, new RegExp(theirs))
  assert.equal(await x.call(await Promise.resolve(x.ctx.agents.create({ name: 'Empty', emoji: 'e' }).id), 'claude_code_status', {}), 'No coding sessions.')
  for (const tool of ['claude_code_status', 'claude_code_stop', 'claude_code_steer', 'claude_code_merge']) {
    await assert.rejects(x.call(x.other, tool, { id: mine, text: 'x' }), /No such session/, tool)
  }
  assert.equal(sessions(x.ctx).get(mine)!.live, true)
})

t('status with an id, steer and stop through the tools', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'work', worktree: 'none' }))
  const s = sessions(x.ctx).get(id)!
  s.files = ['a.ts']
  s.lastText = 'Halfway there'
  sessions(x.ctx).put(s)
  const st = await x.call(x.agentId, 'claude_code_status', { id })
  assert.match(st, /Halfway there/)
  assert.match(st, /Files \(1\): a\.ts/)
  assert.match(st, /state: running/)
  assert.match(await x.call(x.agentId, 'claude_code_steer', { id, text: 'use vitest' }), /Sent/)
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.equal(x.fakes[0]!.pushed[1]!.message.content, 'use vitest')
  assert.match(await x.call(x.agentId, 'claude_code_stop', { id }), /Stopped/)
  assert.equal(sessions(x.ctx).get(id)!.state, 'stopped')
})

t('claude_code_merge enqueues for an own session', () => [[init(), done()]], async (x) => {
  const id = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'work', worktree: 'none' }))
  await waitFor(() => sessions(x.ctx).get(id)!.state === 'idle')
  await assert.rejects(x.call(x.agentId, 'claude_code_merge', { id: 'nope' }), /No such session/)
  const out = await x.call(x.agentId, 'claude_code_merge', { id, mode: 'qa' })
  assert.match(out, /Queued QA job/)
  const jobId = /job (\S+) for/.exec(out)![1]!
  assert.deepEqual(sessions(x.ctx).get(id)!.merge?.jobId, jobId)
  await idle(x.ctx)
})

t('E20: claude_code_merge with a worktree-derived QA command raises a card with the exact command first; Skip waives it', () => [[init(), done()]], async (x) => {
  const id = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'work', worktree: 'none' }))
  await waitFor(() => sessions(x.ctx).get(id)!.state === 'idle')
  fs.writeFileSync(path.join(x.repo, 'package.json'), JSON.stringify({ scripts: { test: 'echo hi' } }))
  const p = x.call(x.agentId, 'claude_code_merge', { id, mode: 'qa' })
  await waitFor(() => x.ctx.approvals.pending().length === 1)
  const card = x.ctx.approvals.pending()[0]!
  assert.match(JSON.stringify(card), /pnpm test/)
  assert.equal(sessions(x.ctx).get(id)!.merge, undefined) // nothing queued before the owner says yes
  await x.ctx.approvals.resolve(card.approvalId, 'deny')
  assert.match(await p, /Not queued.*pnpm test/)
  x.ctx.agents.update(x.agentId, { skipPermissions: true })
  assert.match(await x.call(x.agentId, 'claude_code_merge', { id, mode: 'qa' }), /Queued QA job/)
  await idle(x.ctx)
})

// ---- routes ----
t('routes: config validation rejects a path that is not a git work tree', () => [], async (x) => {
  const cfg = (await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG
  const bad = await x.http('/config', 'PUT', { ...cfg, repos: [{ id: 'z', label: 'Z', path: os.tmpdir(), base: 'main' }] })
  assert.equal(bad.status, 400)
  assert.match(((await bad.json()) as { error: string }).error, /Not a git work tree/)
  assert.equal((await x.http('/config', 'PUT', { ...cfg, repos: [{ id: 'z', label: 'Z', path: x.repo, base: 'main' }] })).status, 200)
})

t('routes: config permissions round trip, defaults kept when omitted, validated', () => [], async (x) => {
  const cfg = (await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG
  assert.deepEqual(cfg.permissions, { mode: 'ask', allowedTools: [], skipPermissions: false, agentDecides: true })
  const { permissions: _p, ...bare } = cfg
  assert.deepEqual(((await (await x.http('/config', 'PUT', bare)).json()) as typeof DEFAULT_CONFIG).permissions, { mode: 'ask', allowedTools: [], skipPermissions: false, agentDecides: true })
  const perms = { mode: 'allowed', allowedTools: ['git', 'WebFetch'], skipPermissions: true, agentDecides: false }
  assert.deepEqual(((await (await x.http('/config', 'PUT', { ...bare, permissions: perms })).json()) as typeof DEFAULT_CONFIG).permissions, perms)
  assert.deepEqual(((await (await x.http('/config', 'PUT', bare)).json()) as typeof DEFAULT_CONFIG).permissions, perms) // omitted keeps what is saved
  for (const bad of [{ ...perms, mode: 'yolo' }, { ...perms, allowedTools: ['']}, { ...perms, allowedTools: Array(51).fill('x') }, { ...perms, skipPermissions: 'yes' }]) assert.equal((await x.http('/config', 'PUT', { ...bare, permissions: bad })).status, 400)
})

t('routes: worktrees list for the picker', () => [], async (x) => {
  g(x.repo, 'worktree', 'add', '-q', '-b', 'side', path.join(x.repo, '.claude', 'worktrees', 'side'))
  const r = await x.http('/repos/r1/worktrees')
  assert.equal(r.status, 200)
  const l = (await r.json()) as { path: string; branch?: string }[]
  assert.deepEqual(l.map((w) => w.branch).sort(), ['main', 'side'])
  assert.equal((await x.http('/repos/nope/worktrees')).status, 404)
})

t('E21: start below 20% free memory is refused with no confirm path; the tool no longer takes confirm', hold, async (x) => {
  mem.level = () => 15
  for (const extra of [{}, { confirm: 'yes' }]) assert.match(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'x', branch: 'low-mem', ...extra }), /free memory is 15%.*cannot be overridden/)
  assert.equal(x.fakes.length, 0)
  assert.equal(sessions(x.ctx).list().length, 0)
  for (const n of ['claude_code_start', 'claude_code_resume']) assert.ok(!('confirm' in (codeTools.find((d) => d.name === n)!.properties ?? {})), n)
  mem.level = () => 20
  assert.match(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'y', branch: 'at-20' }), /Started session/)
  assert.equal(x.fakes.length, 1)
})

t('E21: a fourth concurrent start is refused naming the cap; maxSessions in the config changes it', hold, async (x) => {
  for (const n of [1, 2, 3]) assert.match(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'x', branch: `cap-${n}` }), /Started session/)
  await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'x', branch: 'cap-4' }), /limit of 3 concurrent sessions/)
  assert.equal(x.fakes.length, 3)
  saveConfig(x.ctx, { ...config(x.ctx), maxSessions: 4 })
  assert.match(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'x', branch: 'cap-4' }), /Started session/)
})

t('the owner starts a session over HTTP (A01); a bad token cannot', hold, async (x) => {
  assert.equal((await x.http('/sessions', 'POST', { repoId: 'r1', prompt: 'x', worktree: 'none' }, 'bad')).status, 401)
  assert.equal(x.fakes.length, 0)
  const r = await x.http('/sessions', 'POST', { repoId: 'r1', prompt: 'x', worktree: 'none' })
  assert.equal(r.status, 200)
  const s = await r.json() as { origin: string; agentId: string }
  assert.equal(s.origin, 'user')
  assert.equal(x.fakes.length, 1)
})

t('claude_code_resume resumes an own stopped session, refuses when memory is low', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'x', worktree: 'none' }))
  await assert.rejects(x.call(x.agentId, 'claude_code_resume', { id: 'nope' }), /No such session/)
  await assert.rejects(x.call(x.other, 'claude_code_resume', { id }), /No such session/)
  await stop(x.ctx, id)
  mem.level = () => 15
  assert.match(await x.call(x.agentId, 'claude_code_resume', { id }), /free memory is 15%.*cannot be overridden/)
  assert.equal(x.fakes.length, 1)
  assert.match(await x.call(x.agentId, 'claude_code_resume', { id, prompt: 'go on' }), /free memory is 15%/)
  mem.level = () => 20
  assert.match(await x.call(x.agentId, 'claude_code_resume', { id, prompt: 'go on' }), /Resumed/)
  await waitFor(() => x.fakes[1]!.pushed.length === 1)
  assert.equal(x.fakes[1]!.pushed[0]!.message.content, 'go on')
})

t('claude_code_resume on a live session delivers the prompt instead of refusing', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'x', worktree: 'none' }))
  assert.match(await x.call(x.agentId, 'claude_code_resume', { id }), /already live.*claude_code_steer/)
  assert.match(await x.call(x.agentId, 'claude_code_resume', { id, prompt: 'copy it to downloads' }), /Sent to live session/)
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.equal(x.fakes[0]!.pushed[1]!.message.content, 'copy it to downloads')
})

t('claude_code_logs returns the last events with a header, capped and scoped to the owner', () => [], async (x) => {
  const r = newRec(x.agentId, x.repo, { state: 'idle' })
  sessions(x.ctx).put(r)
  for (let i = 0; i < 60; i++) addEvent(x.ctx, r.id, { kind: 'note', text: `n${i}` })
  const l3 = (await x.call(x.agentId, 'claude_code_logs', { id: r.id, limit: 3 })).split('\n')
  assert.deepEqual(l3.slice(1), ['note: n57', 'note: n58', 'note: n59'])
  assert.match(l3[0]!, new RegExp(r.id))
  assert.equal((await x.call(x.agentId, 'claude_code_logs', { id: r.id })).split('\n').length, 51)
  assert.equal((await x.call(x.agentId, 'claude_code_logs', { id: r.id, limit: 999 })).split('\n').length, 61)
  await assert.rejects(x.call(x.other, 'claude_code_logs', { id: r.id }), /No such session/)
})

t('claude-code is a listed built-in plugin (Settings > Plugins) and its row follows the off switch', () => [], async (x) => {
  const row = () => appRows(x.ctx).find((r) => r.id === 'claude-code')
  assert.equal(row()?.kind, 'builtin')
  assert.equal(row()?.enabledGlobally, true)
  x.ctx.settings.put({ disabledPlugins: ['claude-code'] })
  assert.equal(row()?.enabledGlobally, false)
})

t('plugin off: every route is 404 and the start tool refuses', hold, async (x) => {
  x.ctx.settings.put({ disabledPlugins: ['claude-code'] })
  for (const [p, m] of [['/summary', 'GET'], ['/sessions', 'GET'], ['/config', 'GET']] as const) assert.equal((await x.http(p, m)).status, 404, p)
  await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'x' }), /Claude Code is off/)
  assert.equal(x.fakes.length, 0)
  assert.equal(x.ctx.plugins.activeFor(x.ctx.agents.get(x.agentId)!).some((p) => p.id === 'claude-code'), false)
})

t('routes: session lifecycle, validation and errors', hold, async (x) => {
  const id0 = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'Add route', branch: 'add-route' }))
  const s = (await (await x.http(`/sessions/${id0}`)).json()) as CodeSession & { cardId?: string }
  assert.equal(s.state, 'running')
  assert.equal(s.live, true)
  assert.equal(s.agentId, x.agentId)
  assert.equal(s.branch, 'add-route')
  assert.equal('cardId' in s, false)
  assert.equal('stderrTail' in s, false)

  assert.equal(((await (await x.http('/sessions?all=1')).json()) as CodeSession[]).length, 1)
  assert.equal(((await (await x.http(`/sessions/${s.id}`)).json()) as CodeSession).id, s.id)
  assert.equal((await x.http('/sessions/nope')).status, 404)

  assert.equal((await x.http(`/sessions/${s.id}/steer`, 'POST', { text: '' })).status, 400)
  assert.equal((await x.http('/sessions/nope/steer', 'POST', { text: 'hi' })).status, 404)
  assert.equal((await x.http(`/sessions/${s.id}/steer`, 'POST', { text: 'nope' }, 'dev-tok')).status, 403)
  assert.equal((await x.http(`/sessions/${s.id}/steer`, 'POST', { text: 'nope' }, '')).status, 401)
  assert.equal((await x.http(`/sessions/${s.id}/steer`, 'POST', { text: 'hi' })).status, 200)
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.equal((await x.http(`/sessions/${s.id}/interrupt`, 'POST')).status, 200)
  assert.equal(x.fakes[0]!.interrupts, 1)

  assert.equal((await x.http(`/sessions/${s.id}`, 'DELETE')).status, 409)
  assert.equal((await x.http(`/sessions/${s.id}/resume`, 'POST', {})).status, 409)
  assert.equal((await x.http(`/sessions/${s.id}/stop`, 'POST')).status, 200)
  assert.equal(((await (await x.http(`/sessions/${s.id}`)).json()) as CodeSession).state, 'stopped')
  assert.equal((await x.http(`/sessions/${s.id}/steer`, 'POST', { text: 'hi' })).status, 409)

  const re = await x.http(`/sessions/${s.id}/resume`, 'POST', { prompt: 'go on' })
  assert.equal(re.status, 200)
  assert.equal(((await re.json()) as CodeSession).live, true)
  await waitFor(() => x.fakes[1]!.pushed.length === 1)
  assert.equal(x.fakes[1]!.pushed[0]!.message.content, 'go on')
  assert.equal((await x.http(`/sessions/${s.id}/stop`, 'POST')).status, 200)

  assert.equal((await x.http(`/sessions/${s.id}`, 'DELETE')).status, 200)
  assert.equal((await x.http(`/sessions/${s.id}`)).status, 404)
  assert.equal((x.ctx.db.prepare('SELECT COUNT(*) n FROM claude_code_events WHERE session_id=?').get(s.id) as { n: number }).n, 0)
})

t('routes: resuming a terminal session by uuid in an existing folder', () => [[init()]], async (x) => {
  const uuid = '0b6c1d6e-1f2a-4c3b-9d4e-5f6a7b8c9d0e'
  const s = sessions(x.ctx).get(idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', resume: uuid, worktree: x.repo, prompt: 'go' })))!
  assert.equal(s.cwd, x.repo)
  assert.equal(x.fakes[0]!.options.resume, uuid)
  await waitFor(() => x.fakes[0]!.pushed.length === 1)
  assert.equal(x.fakes[0]!.pushed[0]!.message.content, 'go')
})

t('routes: events paging with after and limit', () => [], async (x) => {
  const r = newRec(x.agentId, x.repo, { state: 'idle' })
  sessions(x.ctx).put(r)
  for (let i = 0; i < 7; i++) addEvent(x.ctx, r.id, { kind: 'note', text: `n${i}` })
  const get = async (q: string) => (await (await x.http(`/sessions/${r.id}/events${q}`)).json()) as CodeEvent[]
  assert.deepEqual((await get('')).map((e) => e.seq), [1, 2, 3, 4, 5, 6, 7])
  assert.deepEqual((await get('?after=3')).map((e) => e.seq), [4, 5, 6, 7])
  assert.deepEqual((await get('?after=2&limit=2')).map((e) => e.seq), [3, 4])
  assert.deepEqual((await get('?after=junk&limit=0')).map((e) => e.seq), [1])
  assert.equal((await get('?limit=99999')).length, 7)
  assert.equal((await x.http('/sessions/nope/events')).status, 404)
})

t('claude_code_start rejects a resume that is not a UUID', () => [], async (x) => {
  await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'p', resume: 'nope' }), /UUID/)
})

t('routes: mergeInto must be a checkout of the same repo (a worktree is fine)', () => [], async (x) => {
  const cfg = (await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG
  const wt = path.join(x.repo, '.claude', 'worktrees', 'side')
  g(x.repo, 'worktree', 'add', '-q', '-b', 'side', wt)
  const foreign = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-foreign-')))
  try {
    g(foreign, 'init', '-q', '-b', 'main')
    const put = (mergeInto: string) => x.http('/config', 'PUT', { ...cfg, repos: [{ id: 'z', label: 'Z', path: x.repo, base: 'main', mergeInto }] })
    const bad = await put(foreign)
    assert.equal(bad.status, 400)
    assert.match(((await bad.json()) as { error: string }).error, /same repo/)
    assert.equal((await put(wt)).status, 200)
    assert.equal((await put(x.repo)).status, 200)
  } finally {
    fs.rmSync(foreign, { recursive: true, force: true })
  }
})

t('budget: claude_code_start returns the limit error and never starts the SDK when the hard stop is hit', hold, async (x) => {
  x.ctx.settings.put({ budget: { dailyUsdTotal: 1000, dailyUsdPerBot: 1000, perFeature: { 'claude-code': 5 }, ntfy: false } })
  x.ctx.usage.record({ agentId: x.agentId, source: 'claude-code', model: 'claude-sonnet-4-5', tokens: { input: 10e6, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } })
  await assert.rejects(x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'p', worktree: 'none' }), /Daily claude-code spend limit reached/)
  assert.equal(x.fakes.length, 0)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.equal(x.ctx.audit.list().filter((e) => e.kind === 'budget_refusal').length, 1)
  x.ctx.settings.put({ budget: { hardStop: false } })
  assert.match(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'p', worktree: 'none' }), /Started session/)
})

// ---- connect: add repo + candidates ----
const mkRepo = (branch = 'main') => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-add-')))
  g(d, 'init', '-q', '-b', branch)
  return d
}
t('routes: POST /repos adds a repo, is idempotent, rejects a bad path, flips status to ready', () => [], async (x) => {
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [] })
  const m = x.ctx.plugins.get('claude-code')!
  assert.equal(x.ctx.plugins.status(m).state, 'ready') // an app: no repo needed to be ready
  const dir = mkRepo('trunk')
  g(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  try {
    const r = await x.http('/repos', 'POST', { path: dir })
    assert.equal(r.status, 200)
    const cfg = (await r.json()) as typeof DEFAULT_CONFIG
    assert.deepEqual(cfg.repos.map((p) => [p.id, p.label, p.path, p.base]), [[path.basename(dir).toLowerCase(), path.basename(dir), dir, 'trunk']])
    assert.equal(x.ctx.plugins.status(m).state, 'ready')
    assert.equal(((await (await x.http('/repos', 'POST', { path: dir })).json()) as typeof DEFAULT_CONFIG).repos.length, 1)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  assert.equal((await x.http('/repos', 'POST', { path: os.tmpdir() })).status, 400)
  assert.equal((await x.http('/repos', 'POST', { path: 'relative' })).status, 400)
})

t('routes: GET /repos/candidates lists main checkouts from recent Claude sessions, minus configured ones', () => [], async (x) => {
  const main = mkRepo()
  g(main, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  const wt = path.join(main, '.claude', 'worktrees', 'w')
  g(main, 'worktree', 'add', '-q', '-b', 'w', wt)
  const plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-plain-')))
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-claude-'))
  const proj = (name: string, cwd: string) => {
    fs.mkdirSync(path.join(cfgDir, 'projects', name), { recursive: true })
    fs.writeFileSync(path.join(cfgDir, 'projects', name, 's.jsonl'), `{"type":"summary"}\n${JSON.stringify({ cwd })}\n`)
  }
  proj('a', wt); proj('b', plain); proj('c', x.repo); proj('d', '/nonexistent/zzz')
  fs.mkdirSync(path.join(cfgDir, 'projects', 'empty'), { recursive: true })
  const prev = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = cfgDir
  try {
    const list = (await (await x.http('/repos/candidates')).json()) as { path: string; label: string; lastUsedAt: number }[]
    assert.deepEqual(list.map((c) => c.path), [main]) // worktree -> main checkout; plain/missing dropped; configured x.repo excluded
    assert.equal(list[0]!.label, path.basename(main))
    assert.ok(list[0]!.lastUsedAt > 0)
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev
    for (const d of [main, plain, cfgDir]) fs.rmSync(d, { recursive: true, force: true })
  }
})

// ---- app status + choose-repo card ----
t('status: ready with zero repos; apiKey without a key needs a key (connectVia key)', () => [], async (x) => {
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [] })
  const m = x.ctx.plugins.get('claude-code')!
  assert.equal(m.app, true)
  assert.equal(x.ctx.plugins.status(m).state, 'ready')
  const keys = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].map((k) => [k, process.env[k]] as const)
  for (const [k] of keys) delete process.env[k]
  try {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    try {
      saveConfig(ctx, { ...DEFAULT_CONFIG, auth: 'apiKey' })
      const st = ctx.plugins.status(ctx.plugins.get('claude-code')!)
      assert.equal(st.state, 'needs_connection')
      assert.match(st.hint ?? '', /Anthropic API key/)
      assert.deepEqual(m.connectVia?.(ctx), { kind: 'key', provider: 'anthropic', label: 'Anthropic API key' })
    } finally { cleanup() }
  } finally { for (const [k, v] of keys) if (v !== undefined) process.env[k] = v }
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, auth: 'apiKey' })
  assert.equal(x.ctx.plugins.status(m).state, 'ready') // x.ctx has a saved key
})

const cards = (x: X) => x.ctx.tx.page(x.agentId).filter((e) => e.body.kind === 'widget' && e.body.type === 'claude-code.pick_repo')

for (const [name, repo] of [['no repo', undefined], ['an unknown repo', 'nope']] as const) {
  t(`claude_code_start with ${name} posts a pick_repo card and starts nothing`, hold, async (x) => {
    const out = await x.call(x.agentId, 'claude_code_start', { ...(repo ? { repo } : {}), prompt: 'Do it', title: 'T', worktree: 'none' })
    assert.match(out, /Waiting for the owner to choose which repo folder/)
    assert.equal(sessions(x.ctx).list().length, 0)
    assert.equal(x.fakes.length, 0)
    const [c] = cards(x)
    assert.ok(c && c.body.kind === 'widget' && c.body.state === 'active')
    const d = c!.body.kind === 'widget' ? (c!.body.data as { brief: { prompt: string; title: string; worktree: string }; choices: { path: string; configured: boolean }[] }) : undefined!
    assert.deepEqual([d.brief.prompt, d.brief.title, d.brief.worktree], ['Do it', 'T', 'none'])
    assert.ok(d.choices.some((ch) => ch.path === x.repo && ch.configured))
    assert.equal(x.ctx.plugins.get('claude-code') && (await x.http('/config').then((r) => r.json()) as typeof DEFAULT_CONFIG).repos.length, 1)
  })
}

t('a hand-opened session is origin user; a stored record without origin reads as agent', hold, async (x) => {
  const s = await create(x.ctx, { agentId: x.agentId, source: 'user', origin: 'user', repoId: 'r1', prompt: 'by hand', worktree: 'none' })
  assert.ok(!('needsConfirmation' in s))
  assert.equal(s.origin, 'user')
  assert.equal(pub(s).origin, 'user')
  const old = sessions(x.ctx).get(s.id)!
  delete (old as { origin?: string }).origin
  sessions(x.ctx).put(old)
  assert.equal(originOf(sessions(x.ctx).get(s.id)!), 'agent')
  assert.equal(pub(sessions(x.ctx).get(s.id)!).origin, 'agent')
})

t('claude_code_start matches a repo by label (any case) or path', hold, async (x) => {
  assert.match(await x.call(x.agentId, 'claude_code_start', { repo: 'rEPo', prompt: 'p', worktree: 'none' }), /Started session/)
  assert.match(await x.call(x.agentId, 'claude_code_start', { repo: x.repo, prompt: 'p', worktree: 'none' }), /Started session/)
  assert.equal(cards(x).length, 0)
})

t('pick action: adds the repo, starts the stored brief, a second pick is refused; a non-repo adds nothing', hold, async (x) => {
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [] })
  await x.call(x.agentId, 'claude_code_start', { prompt: 'Build it', title: 'Build', worktree: 'none' })
  const id = cards(x)[0]!.entryId
  const plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-plain-')))
  const dir = mkRepo()
  g(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  try {
    await assert.rejects(runWidgetAction(x.ctx, id, 'pick', { path: plain }), /git repo|git work tree/)
    await assert.rejects(runWidgetAction(x.ctx, id, 'pick', { path: 'relative' }), /git repo/)
    assert.equal(((await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG).repos.length, 0)
    assert.equal(sessions(x.ctx).list().length, 0)
    const w = await runWidgetAction(x.ctx, id, 'pick', { path: dir })
    assert.ok(w.body.state === 'done' && w.body.note === `Started in ${path.basename(dir)}`)
    const ss = sessions(x.ctx).list()
    assert.equal(ss.length, 1)
    assert.deepEqual([ss[0]!.title, ss[0]!.prompt, ss[0]!.cwd, ss[0]!.agentId, ss[0]!.source, ss[0]!.origin], ['Build', 'Build it', dir, x.agentId, 'user', 'agent'])
    assert.equal((w.body.data as { result: { sessionId: string } }).result.sessionId, ss[0]!.id)
    await assert.rejects(runWidgetAction(x.ctx, id, 'pick', { path: dir }), /Already done/)
    assert.equal(sessions(x.ctx).list().length, 1)
    assert.equal(((await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG).repos.length, 1)
  } finally { for (const d of [plain, dir]) fs.rmSync(d, { recursive: true, force: true }) }
})

t('status shows parent, brief and turn id; stale expectedTurnId is rejected for steer and interrupt', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'build the thing', worktree: 'none' }))
  const st = await x.call(x.agentId, 'claude_code_status', {})
  const turn = sessions(x.ctx).get(id)!.turnId!
  assert.ok(turn)
  assert.match(st, new RegExp(`turn ${turn}`))
  assert.match(st, /parent: .*\(chat .+\) · brief: "build the thing"/)
  await assert.rejects(x.call(x.agentId, 'claude_code_steer', { id, text: 'x', expectedTurnId: 'nope' }), /Stale turn: expected nope but the session is on turn/)
  await assert.rejects(x.call(x.agentId, 'claude_code_interrupt', { id, expectedTurnId: 'nope' }), /Stale turn/)
  assert.equal(x.fakes[0]!.pushed.length, 1)
  assert.match(await x.call(x.agentId, 'claude_code_steer', { id, text: 'use vitest', expectedTurnId: turn }), /Sent/)
  assert.match(await x.call(x.agentId, 'claude_code_status', { id }), /brief: "use vitest"/)
  assert.match(await x.call(x.agentId, 'claude_code_interrupt', { id, expectedTurnId: turn }), /Interrupted/)
  assert.equal(x.fakes[0]!.interrupts, 1)
})

t('a note queues without waking or pushing, and is prepended to the next turn', () => [[init(), done()], [init(), { wait: new Gate().promise }]], async (x) => {
  const id = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'first', worktree: 'none' }))
  await waitFor(() => sessions(x.ctx).get(id)!.state === 'idle' && !sessions(x.ctx).get(id)!.live)
  const turn = sessions(x.ctx).get(id)!.turnId
  assert.match(await x.call(x.agentId, 'claude_code_note', { id, text: 'FYI: api moved' }), /Queued/)
  assert.equal(sessions(x.ctx).get(id)!.state, 'idle')
  assert.equal(x.fakes[0]!.pushed.length, 1)
  assert.deepEqual(sessions(x.ctx).get(id)!.pendingNotes, ['FYI: api moved'])
  assert.equal(JSON.stringify(pub(sessions(x.ctx).get(id)!)).includes('pendingNotes'), false)
  assert.ok(events(x.ctx, id).some((e) => e.kind === 'note' && e.text === 'Queued note: FYI: api moved'))
  assert.match(await x.call(x.agentId, 'claude_code_steer', { id, text: 'go' }), /^Resumed .*finished and closed/)
  await waitFor(() => x.fakes.length === 2)
  assert.equal(x.fakes[1]!.pushed[0]!.message.content, '[Notes queued while you were idle]\n- FYI: api moved\n\ngo')
  const after = sessions(x.ctx).get(id)!
  assert.equal(after.pendingNotes, undefined)
  assert.notEqual(after.turnId, turn)
  assert.equal(after.lastBrief, 'go')
})

const gate = new Gate()
t('wait returns on a result event, on timeout, and at once when a session awaits approval', () => [[init(), { wait: gate.promise }, done(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]], async (x) => {
  const a = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'a', worktree: 'none' }))
  const b = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'b', worktree: 'none' }))
  const t0 = Date.now()
  assert.match(await x.call(x.agentId, 'claude_code_wait', { ids: [a, b], timeoutMs: 1 }), /^timed out/)
  assert.ok(Date.now() - t0 >= 900)
  const p = x.call(x.agentId, 'claude_code_wait', { ids: `${a},${b}`, timeoutMs: 20_000 })
  gate.open()
  const out = await p
  assert.match(out, new RegExp(`^News: ${a}`))
  assert.match(out, new RegExp(`${a} · .* · idle · turn `))
  liveRec(x.ctx, b)!.state = 'waiting'
  const t1 = Date.now()
  assert.match(await x.call(x.agentId, 'claude_code_wait', { ids: [b], timeoutMs: 20_000 }), new RegExp(`^News: ${b}`))
  assert.ok(Date.now() - t1 < 1000)
  await assert.rejects(x.call(x.other, 'claude_code_wait', { ids: [a] }), /No such session/)
})

t('gated tools are parentOnly and taint-gated; status/logs/wait are readOnly', () => [], async (x) => {
  const defs = x.ctx.plugins.get('claude-code')!.tools
  for (const n of ['start', 'steer', 'resume', 'merge']) {
    const d = defs.find((y) => y.name === `claude_code_${n}`)!
    assert.deepEqual([d.parentOnly, d.outboundWhenTainted], [true, true], n)
  }
  for (const n of ['status', 'logs', 'wait']) assert.equal(defs.find((y) => y.name === `claude_code_${n}`)!.readOnly, true, n)
})

t('a session started or steered from a tainted turn is marked tainted', () => [[init(), { wait: new Gate().promise }]], async (x) => {
  const a = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'a', worktree: 'none' }, { tainted: true }))
  assert.equal(sessions(x.ctx).get(a)!.tainted, true)
})

t('wait ends at once when the signal aborts mid-wait or is already aborted', () => [[init(), { wait: new Gate().promise }]], async (x) => {
  const a = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'a', worktree: 'none' }))
  const ac = new AbortController()
  const t0 = Date.now()
  const p = x.call(x.agentId, 'claude_code_wait', { ids: [a], timeoutMs: 300_000 }, { signal: ac.signal })
  setTimeout(() => ac.abort(), 20)
  assert.match(await p, /^timed out/)
  assert.ok(Date.now() - t0 < 500)
  const t1 = Date.now()
  ac.abort()
  assert.match(await x.call(x.agentId, 'claude_code_wait', { ids: [a], timeoutMs: 300_000 }, { signal: ac.signal }), /^timed out/)
  assert.ok(Date.now() - t1 < 100)
})

t('wait returns at once on an ended session (closed after its turn, failed or stopped) instead of sleeping to the cap', () => [[init(), say('all done'), done()], [init(), { wait: new Gate().promise }]], async (x) => {
  const a = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'a', worktree: 'none' }))
  await waitFor(() => !sessions(x.ctx).get(a)!.live)
  const t0 = Date.now()
  const out = await x.call(x.agentId, 'claude_code_wait', { ids: [a], timeoutMs: 20_000 })
  assert.match(out, new RegExp(`^News: ${a}`))
  assert.ok(Date.now() - t0 < 1000)
  const b = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'b', worktree: 'none' }))
  await waitFor(() => !!liveRec(x.ctx, b))
  liveRec(x.ctx, b)!.state = 'failed'
  const t1 = Date.now()
  assert.match(await x.call(x.agentId, 'claude_code_wait', { ids: [b], timeoutMs: 20_000 }), new RegExp(`^News: ${b}`))
  assert.ok(Date.now() - t1 < 1000)
})

t('status of an ended session returns the whole final text (to 16 KB) and a git evidence line; a tainted session taints the turn', () => [[init(), say('z'.repeat(9000)), done()]], async (x) => {
  const a = idOf(await x.call(x.agentId, 'claude_code_start', { repo: 'r1', prompt: 'a', worktree: 'none' }))
  await waitFor(() => !sessions(x.ctx).get(a)!.live)
  const turn = { tainted: false, sources: new Set<string>() }
  const out = await x.call(x.agentId, 'claude_code_status', { id: a }, { turn })
  assert.match(out, /Last message: z{9000}\n/)
  assert.match(out, /Git: (no commits|1 commit) since it started.*working tree clean\./)
  assert.match(out, /A check not shown in its output was not run\./)
  assert.equal(turn.tainted, false)
  sessions(x.ctx).put({ ...sessions(x.ctx).get(a)!, tainted: true })
  const t2 = { tainted: false, sources: new Set<string>() }
  assert.match(await x.call(x.agentId, 'claude_code_status', { id: a }, { turn: t2 }), /Last message: z{9000}\n/)
  assert.deepEqual([t2.tainted, [...t2.sources]], [true, ['claude-code']])
})
