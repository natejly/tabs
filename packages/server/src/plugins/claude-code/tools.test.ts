import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { CodeEvent, CodeSession, Initiator } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { appRows } from '../../apps.js'
import { createApp } from '../../http.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { done, Gate, init, installFake, newRec, say } from './fakesdk.js'
import { mem } from './memory.js'
import { runWidgetAction } from '../core/widgets.js'
import { create, liveRec, stop } from './runner.js'
import { registerEngine } from './engines.js'
import { HttpError } from '../../util.js'
import { codeTools } from './tools.js'
import { procEnv } from './procs.js'
procEnv.table = () => [] // never read this computer's real processes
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
  call(agentId: string, tool: string, input: Record<string, unknown>, o?: { signal?: AbortSignal; tainted?: boolean; source?: Initiator; turn?: { tainted: boolean; sources: Set<string> } }): Promise<string>
  http(p: string, method?: string, body?: unknown, token?: string): Promise<Response>
}
const cards = (x: X) => x.ctx.tx.page(x.agentId).filter((e) => e.body.kind === 'widget' && e.body.type === 'claude-code.allow_repo')
function t(name: string, scripts: () => Parameters<typeof installFake>[0], fn: (x: X) => Promise<void>): void {
  test(name, opts, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-repo-')))
    g(repo, 'init', '-q', '-b', 'main')
    g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    const fake = installFake(scripts())
    const orig = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    const other = ctx.agents.create({ name: 'Other', emoji: 'o' }).id
    const app = createApp(ctx, 'tok')
    try {
      await fn({
        ctx, repo, agentId, other, fakes: fake.fakes,
        call: (id, tool, input, o) => ctx.plugins.get('claude-code')!.tools.find((x) => x.name === tool)!.run(input, { ctx, source: o?.source ?? 'user', signal: o?.signal ?? new AbortController().signal, widget: (type: string, data: unknown, fallback: string) => ctx.tx.add(id, ctx.agents.get(id)!.currentSessionId, { kind: 'widget', pluginId: 'claude-code', type, data, fallback, state: 'active' }).entryId, t: { agent: ctx.agents.get(id)!, tAgentId: id, tSessionId: ctx.agents.get(id)!.currentSessionId, mSessionId: 's' }, turn: o?.turn ?? { quiet: false, tainted: !!o?.tainted, sources: new Set<string>(), source: o?.source ?? 'user' as const } } as never),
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
const OWNER = { kind: 'owner' } as const
const idOf = (s: string) => /session (\S+)/.exec(s)![1]!

t('tool metadata: the acting tools are gated through their surface, not a blanket write flag', () => [], async (x) => {
  const tools = x.ctx.plugins.get('claude-code')!.tools
  assert.deepEqual(tools.map((d) => [d.name, !!d.write]), [['code', false], ['code_control', false], ['code_terminal', false], ['code_status', false]])
  const sf = tools.find((d) => d.name === 'code_control')!.surface
  assert.ok(typeof sf === 'function' ? sf({}) : sf, 'code_control acts on a session: it is gated like code')
})

t('code start with worktree new creates the worktree and branch, starts the session and posts the card', hold, async (x) => {
  const out = await x.call(x.agentId, 'code', { action: 'start', repo: 'Repo', prompt: 'Add a hello route\nwith tests', branch: 'hello-route', worktree: 'new' })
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

t('resuming an idle session that never got a first message reopens it idle, sending nothing', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', worktree: 'none' }))
  assert.equal((await x.http(`/sessions/${id}/resume`, 'POST', {})).status, 200)
  assert.equal(x.fakes.length, 0)
  assert.deepEqual([sessions(x.ctx).get(id)!.state, liveRec(x.ctx, id)], ['idle', undefined])
})

t('code start: an unapproved absolute folder gets one Allow card and starts nothing; a missing one is a plain question', hold, async (x) => {
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-other-')))
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-plain-'))
  try {
    g(other, 'init', '-q', '-b', 'main')
    g(other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: other, prompt: 'p', worktree: 'none' }), /Allow card/)
    assert.equal(sessions(x.ctx).list().length, 0)
    assert.equal(cards(x).length, 1)
    assert.equal(config(x.ctx).repos.length, 1) // the Bot cannot add it
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: path.join(other, 'nope-missing'), prompt: 'p' }), /Not started: .*not a folder/)
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: plain, prompt: 'p' }), /Allow card/) // a folder that is not a git repo is fine too
    assert.equal(cards(x).length, 2)
  } finally { fs.rmSync(other, { recursive: true, force: true }); fs.rmSync(plain, { recursive: true, force: true }) }
})

t('code start: Act on its own opens an unapproved folder without a card; a tainted turn still asks', hold, async (x) => {
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-act-')))
  try {
    g(other, 'init', '-q', '-b', 'main')
    g(other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    x.ctx.agents.update(x.agentId, { autonomy: 'high' })
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: other, prompt: 'p', worktree: 'none' }, { tainted: true }), /Allow card/)
    assert.equal(cards(x).length, 1)
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: other, prompt: 'p', worktree: 'none' }), /Started session/)
    assert.equal(cards(x).length, 1) // no new card
    assert.equal(config(x.ctx).repos.some((r) => r.path === other), true)
  } finally { fs.rmSync(other, { recursive: true, force: true }) }
})

t('code start: Skip opens an unapproved folder with no card on a tainted, routine or task turn too', hold, async (x) => {
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-skip-')))
  try {
    g(other, 'init', '-q', '-b', 'main')
    g(other, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
    x.ctx.agents.update(x.agentId, { skipPermissions: true })
    for (const o of [{ tainted: true }, { source: 'routine' as const }, { source: 'task' as const }, { tainted: true, source: 'agent' as const }]) {
      assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: other, prompt: 'p', worktree: 'none' }, o), /Started session/, JSON.stringify(o))
    }
    assert.equal(cards(x).length, 0)
  } finally { fs.rmSync(other, { recursive: true, force: true }) }
})

t('code start: without a prompt the session opens idle and the first message starts it', hold, async (x) => {
  const a = await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', worktree: 'none' })
  const id = idOf(a)
  assert.equal(x.fakes.length, 0) // nothing was sent to a worker
  const s = sessions(x.ctx).get(id)!
  assert.deepEqual([s.state, s.live, s.cwd], ['idle', false, x.repo])
  assert.match(await x.call(x.agentId, 'code', { action: 'message', session: id, prompt: 'hello' }), /Resumed/)
  assert.equal(x.fakes.length, 1)
})

t('code start: none runs in the repo, an existing worktree path works, bad input is refused', hold, async (x) => {
  const a = await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none' })
  assert.equal(sessions(x.ctx).get(idOf(a))!.cwd, x.repo)
  assert.equal(sessions(x.ctx).get(idOf(a))!.branch, 'main')
  g(x.repo, 'worktree', 'add', '-q', '-b', 'side', path.join(x.repo, '.claude', 'worktrees', 'side'))
  const b = await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'p', worktree: path.join(x.repo, '.claude', 'worktrees', 'side') })
  assert.equal(sessions(x.ctx).get(idOf(b))!.branch, 'side')
  await assert.rejects(x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'p', worktree: '/tmp' }), /not a worktree/)
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'nope', prompt: 'p' }), /Not started: No repo called "nope"/)
  await assert.rejects(x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'p', branch: '../evil', worktree: 'new' }), /Branch name/)
})

t('a Bot sees only its own sessions; another Bot gets "No such session"', hold, async (x) => {
  const mine = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'mine', worktree: 'none' }))
  const theirs = idOf(await x.call(x.other, 'code', { action: 'start', repo: 'r1', prompt: 'theirs', worktree: 'new', branch: 'theirs' }))
  const list = await x.call(x.agentId, 'code_status', {})
  assert.match(list, new RegExp(mine))
  assert.doesNotMatch(list, new RegExp(theirs))
  assert.equal(await x.call(await Promise.resolve(x.ctx.agents.create({ name: 'Empty', emoji: 'e' }).id), 'code_status', {}), 'No coding sessions.')
  for (const [tool, input] of [['code_status', { session: mine }], ['code', { action: 'stop', session: mine }], ['code', { action: 'message', session: mine, prompt: 'x' }]] as const) {
    await assert.rejects(x.call(x.other, tool, input), /No session matches|no coding sessions|No session is running/i, tool)
  }
  assert.equal(sessions(x.ctx).get(mine)!.live, true)
})

t('status with an id, steer and stop through the tools', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'work', worktree: 'none' }))
  const s = sessions(x.ctx).get(id)!
  s.files = ['a.ts']
  s.lastText = 'Halfway there'
  sessions(x.ctx).put(s)
  const st = await x.call(x.agentId, 'code_status', { session: id })
  assert.match(st, /Halfway there/)
  assert.match(st, /Files \(1\): a\.ts/)
  assert.match(st, /state: running/)
  assert.match(st, /Review facts \(measured from git/) // the facts part of the review guide; the model narrative has no Bot route
  assert.ok(!/Review guide|narrative/i.test(st.replace(/Review facts[^\n]*/, '')))
  assert.match(await x.call(x.agentId, 'code', { action: 'message', session: id, prompt: 'use vitest' }), /Sent/)
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.equal(x.fakes[0]!.pushed[1]!.message.content, '[Bot Tabby] use vitest') // a Bot's text carries its sender line
  assert.match(await x.call(x.agentId, 'code', { action: 'stop', session: id }), /Stopped/)
  assert.equal(sessions(x.ctx).get(id)!.state, 'stopped')
})

// ---- routes ----
t('routes: config validation rejects a missing folder and keeps a non-git one as a plain folder', () => [], async (x) => {
  const cfg = (await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG
  const bad = await x.http('/config', 'PUT', { ...cfg, repos: [{ id: 'z', label: 'Z', path: path.join(os.tmpdir(), 'cc-no-such-dir-xyz'), base: 'main' }] })
  assert.equal(bad.status, 400)
  assert.match(((await bad.json()) as { error: string }).error, /Folder not found/)
  const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-cfg-plain-'))
  try {
    const ok = await x.http('/config', 'PUT', { ...cfg, repos: [{ id: 'p', label: 'P', path: plain, base: '' }] })
    assert.equal(ok.status, 200)
    assert.equal(((await ok.json()) as typeof DEFAULT_CONFIG).repos[0]!.vcs, 'none')
  } finally { fs.rmSync(plain, { recursive: true, force: true }) }
  assert.equal((await x.http('/config', 'PUT', { ...cfg, repos: [{ id: 'z', label: 'Z', path: x.repo, base: 'main' }] })).status, 200)
})

t('routes: repo permissionMode accepts ask/edits and rejects anything else', () => [], async (x) => {
  const cfg = (await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG
  const put = (permissionMode: unknown) => x.http('/config', 'PUT', { ...cfg, repos: [{ id: 'z', label: 'Z', path: x.repo, base: 'main', permissionMode }] })
  assert.equal((await put('edits')).status, 200)
  assert.equal(((await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG).repos[0]!.permissionMode, 'edits')
  assert.equal((await put('ask')).status, 200)
  assert.equal((await put('auto')).status, 400)
  assert.equal((await put('bypass')).status, 400)
})

t('routes: config permissions round trip, defaults kept when omitted, validated', () => [], async (x) => {
  const cfg = (await (await x.http('/config')).json()) as typeof DEFAULT_CONFIG
  assert.deepEqual(cfg.permissions, { mode: 'auto', allowedTools: [], skipPermissions: false, agentDecides: true })
  const { permissions: _p, ...bare } = cfg
  assert.deepEqual(((await (await x.http('/config', 'PUT', bare)).json()) as typeof DEFAULT_CONFIG).permissions, { mode: 'auto', allowedTools: [], skipPermissions: false, agentDecides: true })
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
  for (const extra of [{}, { confirm: 'yes' }]) assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x', branch: 'low-mem', worktree: 'new', ...extra }), /free memory is 15%.*try again in a few minutes.*cannot be overridden/)
  assert.equal(x.fakes.length, 0)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.ok(!('confirm' in (codeTools.find((d) => d.name === 'code')!.properties ?? {})))
  mem.level = () => 20
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'y', branch: 'at-20', worktree: 'new' }), /Started session/)
  assert.equal(x.fakes.length, 1)
})

t('E21: a fifth concurrent start is refused naming the cap; maxSessions in the config changes it', () => [...hold(), [init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]], async (x) => {
  for (const n of [1, 2, 3, 4]) assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x', branch: `cap-${n}`, worktree: 'new' }), /Started session/)
  await assert.rejects(x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x', branch: 'cap-5', worktree: 'new' }), /4 sessions are already running/)
  assert.equal(x.fakes.length, 4)
  saveConfig(x.ctx, { ...config(x.ctx), maxSessions: 5 })
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x', branch: 'cap-5', worktree: 'new' }), /Started session/)
})

t('the only HTTP route to start a session is the owner\'s (New tab): no token is 401 and a body without an engine is refused (ownerstart.test.ts covers the rest)', hold, async (x) => {
  assert.equal((await x.http('/sessions', 'POST', { repoId: 'r1', prompt: 'x' }, '')).status, 401)
  assert.equal((await x.http('/sessions', 'POST', { repoId: 'r1', prompt: 'x' })).status, 400)
  assert.equal(x.fakes.length, 0)
})

t('code message resumes an own stopped session, refuses when memory is low', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x', worktree: 'none' }))
  await assert.rejects(x.call(x.agentId, 'code', { action: 'message', session: 'nope', prompt: 'p' }), /No session matches/)
  await assert.rejects(x.call(x.other, 'code', { action: 'message', session: id, prompt: 'p' }), /No session matches|no coding sessions/i)
  await stop(x.ctx, id)
  mem.level = () => 15
  assert.match(await x.call(x.agentId, 'code', { action: 'message', prompt: 'go on' }), /free memory is 15%.*try again in a few minutes.*cannot be overridden/) // no words: the latest session, since none is running
  assert.equal(x.fakes.length, 1)
  mem.level = () => 20
  assert.match(await x.call(x.agentId, 'code', { action: 'message', session: id, prompt: 'go on' }), /Resumed/)
  await waitFor(() => x.fakes[1]!.pushed.length === 1)
  assert.equal(x.fakes[1]!.pushed[0]!.message.content, '[Bot Tabby] go on')
})

t('code message on the one running session needs no id: it is delivered to it', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x', worktree: 'none' }))
  assert.match(await x.call(x.agentId, 'code', { action: 'message', prompt: 'copy it to downloads' }), /Sent to/)
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  assert.equal(x.fakes[0]!.pushed[1]!.message.content, '[Bot Tabby] copy it to downloads')
  assert.ok(sessions(x.ctx).get(id)!.live)
})

t('several running sessions: words pick one; no words and several fit is a plain question, never a guess', hold, async (x) => {
  const a = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'a', title: 'Fix login test', worktree: 'new' }))
  const b = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'b', title: 'Add dark mode', worktree: 'new' }))
  const ask = /2 sessions are running: (?=.*Fix login test)(?=.*Add dark mode).*Ask the owner in plain words/
  assert.match(String(await x.call(x.agentId, 'code', { action: 'message', prompt: 'x' }).catch((e: Error) => e.message)), ask)
  assert.match(String(await x.call(x.agentId, 'code', { action: 'stop' }).catch((e: Error) => e.message)), ask)
  assert.match(await x.call(x.agentId, 'code', { action: 'message', session: 'dark mode', prompt: 'also dark' }), /Sent to "Add dark mode"/)
  assert.match(await x.call(x.agentId, 'code', { action: 'stop', session: 'login' }), /Stopped "Fix login test"/)
  assert.equal(sessions(x.ctx).get(a)!.state, 'stopped')
  assert.ok(sessions(x.ctx).get(b)!.live)
  assert.match(await x.call(x.agentId, 'code', { action: 'stop' }), /Stopped "Add dark mode"/) // one left running: no words needed
  assert.match(String(await x.call(x.agentId, 'code', { action: 'stop' }).catch((e: Error) => e.message)), /No session is running/)
})

t('code finish asks the session to ship with the server\'s own contract (branch mode here: nothing is pushed)', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x', worktree: 'new' })) // new worktree, no origin remote
  const out = await x.call(x.agentId, 'code', { action: 'finish' })
  assert.match(out, /Sent to/)
  assert.match(out, /Nothing will be pushed: There is no origin remote/)
  await waitFor(() => x.fakes[0]!.pushed.length === 2)
  const sent = String(x.fakes[0]!.pushed[1]!.message.content)
  assert.match(sent, /^\[Bot Tabby\] The owner says to ship it\. Work only on branch /)
  assert.match(sent, /Do not push/)
  const s = sessions(x.ctx).get(id)!
  s.result = { at: 1, pr: { url: 'https://example.test/pr/1', number: 1, state: 'open', draft: false, verifiedAt: 1 } } as never
  sessions(x.ctx).put(s)
  assert.match(await x.call(x.agentId, 'code', { action: 'finish' }), /already has an open pull request: https:\/\/example\.test\/pr\/1/)
})


t('claude-code is a listed built-in plugin (Settings > Plugins) and its row follows the off switch', () => [], async (x) => {
  const row = () => appRows(x.ctx).find((r) => r.id === 'claude-code')
  assert.equal(row()?.kind, 'builtin')
  assert.equal(row()?.enabledGlobally, true)
  x.ctx.settings.put({ disabledPlugins: ['claude-code'] }, 'owner')
  assert.equal(row()?.enabledGlobally, false)
})

t('plugin off: every route is 404 and the start tool refuses', hold, async (x) => {
  x.ctx.settings.put({ disabledPlugins: ['claude-code'] }, 'owner')
  for (const [p, m] of [['/summary', 'GET'], ['/sessions', 'GET'], ['/config', 'GET']] as const) assert.equal((await x.http(p, m)).status, 404, p)
  await assert.rejects(x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'x' }), /Claude Code is off/)
  assert.equal(x.fakes.length, 0)
  assert.equal(x.ctx.plugins.activeFor(x.ctx.agents.get(x.agentId)!).some((p) => p.id === 'claude-code'), false)
})

t('routes: session lifecycle, validation and errors', hold, async (x) => {
  const id0 = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'Add route', branch: 'add-route', worktree: 'new' }))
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
  assert.equal((await x.http('/sessions/nope/interrupt', 'POST')).status, 404)
  assert.equal((await x.http(`/sessions/${s.id}/interrupt`, 'POST', undefined, 'dev-tok')).status, 403) // owner-only
  assert.equal((await x.http(`/sessions/${s.id}/interrupt`, 'POST')).status, 200)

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
  const s = sessions(x.ctx).get(idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', resume: uuid, worktree: x.repo, prompt: 'go' })))!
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

t('code start rejects a resume that is not a UUID', () => [], async (x) => {
  await assert.rejects(x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'p', resume: 'nope' }), /UUID/)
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

t('budget: code start returns the limit error and never starts the SDK when the hard stop is hit', hold, async (x) => {
  x.ctx.settings.put({ budget: { dailyUsdTotal: 1000, dailyUsdPerBot: 1000, perFeature: { 'claude-code': 5 }, ntfy: false } }, 'owner')
  x.ctx.usage.record({ agentId: x.agentId, source: 'claude-code', model: 'claude-sonnet-4-5', tokens: { input: 10e6, output: 0, cacheRead: 0, cacheWrite: 0, serverTools: 0 } })
  await assert.rejects(x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none' }), /Daily claude-code spend limit reached/)
  assert.equal(x.fakes.length, 0)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.equal(x.ctx.audit.list().filter((e) => e.kind === 'budget_refusal').length, 1)
  x.ctx.settings.put({ budget: { hardStop: false } }, 'owner')
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'p', worktree: 'none' }), /Started session/)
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
  assert.equal((await x.http('/repos', 'POST', { path: path.join(os.tmpdir(), 'cc-no-such-dir-xyz') })).status, 400)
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
t('status: ready with zero repos', () => [], async (x) => {
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [] })
  const m = x.ctx.plugins.get('claude-code')!
  assert.equal(m.app, true)
  assert.equal(x.ctx.plugins.status(m).state, 'ready')
})


t('code start with no repo: the Bot\'s last repo, else the only approved one, else a plain question; never a card', hold, async (x) => {
  const a = await x.call(x.agentId, 'code', { action: 'start', prompt: 'p', worktree: 'none' }) // one approved repo
  assert.match(a, /Started session/)
  assert.equal(sessions(x.ctx).get(idOf(a))!.repoId, 'r1')
  const other = mkRepo()
  // a second approved repo makes "no repo" a guess: last used wins
  saveConfig(x.ctx, { ...config(x.ctx), maxSessions: 10, repos: [...config(x.ctx).repos, { id: 'zed', label: 'Zed', path: other, base: 'main' }] })
  assert.equal(sessions(x.ctx).get(idOf(await x.call(x.agentId, 'code', { action: 'start', prompt: 'p', worktree: 'new', branch: 'nr-1' })))!.repoId, 'r1')
  assert.equal(sessions(x.ctx).get(idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'zed', prompt: 'p', worktree: 'none' })))!.repoId, 'zed')
  for (const z of sessions(x.ctx).list().filter((q) => q.repoId === 'zed')) await stop(x.ctx, z.id) // one live worker per folder
  assert.equal(sessions(x.ctx).get(idOf(await x.call(x.agentId, 'code', { action: 'start', prompt: 'p', worktree: 'none' })))!.repoId, 'zed') // now the last one
  const n = sessions(x.ctx).list().length
  assert.match(await x.call(x.other, 'code', { action: 'start', prompt: 'p', worktree: 'none' }), /Not started: Which repo.*Approved: .*Zed/) // another Bot with no history and two repos: ask
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [] })
  assert.match(await x.call(x.other, 'code', { action: 'start', prompt: 'p' }), /Not started: No repo is approved yet/)
  assert.equal(sessions(x.ctx).list().length, n)
  assert.equal(cards(x).length, 0)
  fs.rmSync(other, { recursive: true, force: true })
})

t('code start by name: partial match, ambiguity starts nothing, a recent unapproved folder gets the Allow card', hold, async (x) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cc-names-')))
  const mk = (n: string) => { const d = path.join(root, n); fs.mkdirSync(d); g(d, 'init', '-q', '-b', 'main'); g(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i'); return d }
  const [a1, a2, fresh] = [mk('web-app'), mk('web-api'), mk('fresh-thing')]
  const prev = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = path.join(root, 'cfg')
  fs.mkdirSync(path.join(root, 'cfg', 'projects', 'p1'), { recursive: true })
  fs.writeFileSync(path.join(root, 'cfg', 'projects', 'p1', 's.jsonl'), JSON.stringify({ cwd: fresh }) + '\n')
  try {
    saveConfig(x.ctx, { ...config(x.ctx), repos: [...config(x.ctx).repos, { id: 'web-app', label: 'web-app', path: a1, base: 'main' }, { id: 'web-api', label: 'web-api', path: a2, base: 'main' }] })
    assert.equal(sessions(x.ctx).get(idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'APP', prompt: 'p', worktree: 'none' })))!.repoId, 'web-app')
    const n = sessions(x.ctx).list().length
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'web', prompt: 'p', worktree: 'none' }), /more than one repo: web-app, web-api/)
    assert.equal(sessions(x.ctx).list().length, n)
    assert.equal(cards(x).length, 0)
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'fresh', prompt: 'p', worktree: 'none' }), /Allow card for fresh-thing/)
    const d = cards(x)[0]!.body as { data: { path: string; question: string } }
    assert.equal(d.data.path, fresh)
    assert.match(d.data.question, /^Let .+ work in .*fresh-thing\?$/)
    assert.equal(sessions(x.ctx).list().length, n)
    assert.equal(config(x.ctx).repos.length, 3)
  } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev; fs.rmSync(root, { recursive: true, force: true }) }
})

t('the Bot sees the approved repo names in its context, only with the start tool', hold, async (x) => {
  const m = x.ctx.plugins.get('claude-code')!
  const agent = x.ctx.agents.get(x.agentId)!
  assert.match(String(await m.context!(x.ctx, agent, () => true)), /^Repos for code start: .+\.$/)
  assert.equal(await m.context!(x.ctx, agent, () => false), undefined)
})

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

t('code start matches a repo by label (any case) or path', hold, async (x) => {
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: 'rEPo', prompt: 'p', worktree: 'new', branch: 'lbl-1' }), /Started session/)
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: x.repo, prompt: 'p', worktree: 'new', branch: 'lbl-2' }), /Started session/)
  assert.equal(cards(x).length, 0)
})

t('allow action: adds the repo, starts the stored brief, a second tap is refused; decline starts nothing and adds nothing', hold, async (x) => {
  const dir = mkRepo()
  g(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  const dir2 = mkRepo()
  g(dir2, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  try {
    await x.call(x.agentId, 'code', { action: 'start', repo: dir, prompt: 'Build it', title: 'Build', worktree: 'none' })
    await x.call(x.agentId, 'code', { action: 'start', repo: dir2, prompt: 'No', title: 'No', worktree: 'none' })
    const [id, id2] = cards(x).map((c) => c.entryId)
    const nope = await runWidgetAction(x.ctx, id2!, 'decline', {}, OWNER)
    assert.ok(nope.body.state === 'done' && nope.body.note === 'Not now')
    assert.equal(sessions(x.ctx).list().length, 0)
    assert.equal(config(x.ctx).repos.length, 1)
    const w = await runWidgetAction(x.ctx, id!, 'allow', {}, OWNER)
    assert.ok(w.body.state === 'done' && w.body.note === `Started in ${path.basename(dir)}`)
    const ss = sessions(x.ctx).list()
    assert.equal(ss.length, 1)
    assert.deepEqual([ss[0]!.title, ss[0]!.prompt, ss[0]!.cwd, ss[0]!.agentId, ss[0]!.source, ss[0]!.origin], ['Build', 'Build it', dir, x.agentId, 'user', 'agent'])
    assert.equal((w.body.data as { result: { sessionId: string } }).result.sessionId, ss[0]!.id)
    await assert.rejects(runWidgetAction(x.ctx, id!, 'allow', {}, OWNER), /Already done/)
    assert.equal(sessions(x.ctx).list().length, 1)
    assert.equal(config(x.ctx).repos.length, 2)
    // approved now: the same folder starts with no card
    await stop(x.ctx, ss[0]!.id) // ended: the same folder may be used again
    assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: dir, prompt: 'again', worktree: 'none' }), /Started session/)
  } finally { for (const d of [dir, dir2]) fs.rmSync(d, { recursive: true, force: true }) }
})

const unapproved = async (x: X, o?: Parameters<X['call']>[3]): Promise<{ dir: string; id: string }> => {
  const dir = mkRepo()
  g(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  await x.call(x.agentId, 'code', { action: 'start', repo: dir, prompt: 'Build it', title: 'Build', worktree: 'none' }, o)
  return { dir, id: cards(x).at(-1)!.entryId }
}

t('allow card: a limited device token is refused and nothing starts; the owner and an owner-grant device may press it', hold, async (x) => {
  const { dir, id } = await unapproved(x)
  const before = config(x.ctx).repos.length
  try {
    await assert.rejects(runWidgetAction(x.ctx, id, 'allow', {}, { kind: 'device', deviceId: 'd1' }), (e: unknown) => e instanceof HttpError && e.status === 403)
    await assert.rejects(runWidgetAction(x.ctx, id, 'allow', {}), (e: unknown) => e instanceof HttpError && e.status === 403, 'no principal at all')
    assert.equal(sessions(x.ctx).list().length, 0)
    assert.equal(config(x.ctx).repos.length, before, 'the folder was not added')
    assert.equal((x.ctx.tx.get(id)!.body as { state: string }).state, 'active', 'the card is still waiting for the owner')
    await runWidgetAction(x.ctx, id, 'allow', {}, { kind: 'owner', via: 'd1' })
    assert.equal(sessions(x.ctx).list().length, 1)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

t('allow card: the session it starts carries the source and taint of the request that raised the card', hold, async (x) => {
  const { dir, id } = await unapproved(x, { source: 'routine', turn: { tainted: true, sources: new Set(['web', 'mcp:mail']) } })
  try {
    await runWidgetAction(x.ctx, id, 'allow', {}, OWNER)
    const s = sessions(x.ctx).list()[0]!
    assert.deepEqual([s.source, s.origin, s.tainted, [...(s.taintSources ?? [])].sort()], ['routine', 'agent', true, ['mcp:mail', 'web']])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

t('allow card: a card from before the source was stored starts tainted and unattended, never as a clean owner session', hold, async (x) => {
  const { dir, id } = await unapproved(x)
  try {
    const e = x.ctx.tx.get(id)!
    const { source: _s, tainted: _t, taintSources: _ts, ...old } = (e.body as unknown as { data: Record<string, unknown> }).data
    x.ctx.tx.update(id, { data: old } as never)
    await runWidgetAction(x.ctx, id, 'allow', {}, OWNER)
    const s = sessions(x.ctx).list()[0]!
    assert.deepEqual([s.source, s.tainted], ['agent', true])
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

t('status shows parent, brief and turn id', hold, async (x) => {
  const id = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'build the thing', worktree: 'none' }))
  const st = await x.call(x.agentId, 'code_status', {})
  const turn = sessions(x.ctx).get(id)!.turnId!
  assert.ok(turn)
  assert.match(st, new RegExp(`turn ${turn}`))
  assert.match(st, /parent: .*\(chat .+\) · brief: "build the thing"/)
  assert.match(await x.call(x.agentId, 'code', { action: 'message', session: id, prompt: 'use vitest' }), /Sent/)
  assert.match(await x.call(x.agentId, 'code_status', { session: id }), /brief: "use vitest"/)
})

t('gated tools are parentOnly and taint-gated; status is readOnly', () => [], async (x) => {
  const defs = x.ctx.plugins.get('claude-code')!.tools
  const d = defs.find((y) => y.name === 'code')!
  assert.deepEqual([d.parentOnly, d.outboundWhenTainted], [true, true])
  assert.deepEqual(['start', 'message', 'finish', 'stop'].map((action) => [action, (d.surface as (i: Record<string, unknown>) => unknown)({ action }), d.taintGate!({ action })]), [['start', 'writes', true], ['message', 'writes', true], ['finish', 'writes', true], ['stop', undefined, false]])
  assert.equal(defs.find((y) => y.name === 'code_status')!.readOnly, true)
})

t('a session started or steered from a tainted turn is marked tainted', () => [[init(), { wait: new Gate().promise }]], async (x) => {
  const a = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'a', worktree: 'none' }, { tainted: true }))
  assert.equal(sessions(x.ctx).get(a)!.tainted, true)
})

t('status of an ended session returns the whole final text (to 16 KB) and a git evidence line; a tainted session taints the turn', () => [[init(), say('z'.repeat(9000)), done()]], async (x) => {
  const a = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'a', worktree: 'none' }))
  await waitFor(() => !sessions(x.ctx).get(a)!.live)
  const turn = { tainted: false, sources: new Set<string>() }
  const out = await x.call(x.agentId, 'code_status', { session: a }, { turn })
  assert.match(out, /Last message: z{9000}\n/)
  assert.match(out, /Git: (no commits|1 commit) since it started.*working tree clean\./)
  assert.match(out, /A check not shown in its output was not run\./)
  assert.deepEqual([turn.tainted, [...turn.sources]], [true, ['claude-code']]) // a clean session's output is untrusted too
  sessions(x.ctx).put({ ...sessions(x.ctx).get(a)!, tainted: true, taintSources: ['web'] })
  const t2 = { tainted: false, sources: new Set<string>() }
  assert.match(await x.call(x.agentId, 'code_status', { session: a }, { turn: t2 }), /Last message: z{9000}\n/)
  assert.deepEqual([t2.tainted, [...t2.sources].sort()], [true, ['claude-code', 'web']])
})

t('a session created from a tainted turn keeps its sources, and status of it (by id or in the list) taints with them', () => [[init(), { wait: new Gate().promise }]], async (x) => {
  const turn = { tainted: true, sources: new Set(['web', 'mcp:mail']) }
  const a = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'a', worktree: 'none' }, { turn }))
  assert.deepEqual(sessions(x.ctx).get(a)!.taintSources!.sort(), ['mcp:mail', 'web'])
  for (const input of [{ session: a }, {}]) {
    const t2 = { tainted: false, sources: new Set<string>() }
    await x.call(x.agentId, 'code_status', input, { turn: t2 })
    assert.deepEqual([t2.tainted, [...t2.sources].sort()], [true, ['claude-code', 'mcp:mail', 'web']])
  }
  const t3 = { tainted: true, sources: new Set(['pdf']) } // a later steer from another tainted turn adds its sources
  await x.call(x.agentId, 'code', { action: 'message', session: a, prompt: 'more' }, { turn: t3 })
  assert.deepEqual(sessions(x.ctx).get(a)!.taintSources!.sort(), ['mcp:mail', 'pdf', 'web'])
  const none = idOf(await x.call(x.agentId, 'code', { action: 'start', repo: 'r1', prompt: 'b', worktree: 'new', branch: 'clean-1' })) // clean turn: no stored sources, old-record shape
  assert.equal(sessions(x.ctx).get(none)!.taintSources, undefined)
})

t('the plugin manifest lists status as untrusted, so a sibling outbound call in the same round is gated too', () => [], async (x) => {
  assert.deepEqual(x.ctx.plugins.get('claude-code')!.untrusted, ['code_status'])
})

const prep = async (x: X, input: Record<string, unknown>, agentId = x.agentId): Promise<Record<string, unknown>> => {
  const d = codeTools.find((y) => y.name === 'code')!
  return d.prepare!(input, { ctx: x.ctx, t: { agent: x.ctx.agents.get(agentId)! }, turn: { tainted: false, sources: new Set() }, signal: new AbortController().signal } as never)
}

t('prepare maps the owner\'s words: effort and model words resolve, an unknown word falls back with one line, a vague repo is refused before any card', () => [], async (x) => {
  const r = await prep(x, { action: 'start', repo: 'r1', prompt: 'fix the flaky login test', model: 'use opus', effort: 'go hard', worktree: 'none' })
  assert.deepEqual([r.engine, r.model, r.effort, r.notes], ['claude-code', 'opus', 'high', undefined])
  const u = await prep(x, { action: 'start', repo: 'r1', prompt: 'fix the flaky login test', model: 'zorp-9000', effort: 'sideways', engine: 'banana', worktree: 'none' })
  assert.deepEqual([u.engine, u.model, u.effort], ['claude-code', undefined, undefined])
  assert.match(String(u.notes), /engine "banana".*model "zorp-9000".*effort "sideways"|effort "sideways".*model|model "zorp-9000"/s)
  await assert.rejects(prep(x, { action: 'start', repo: 'nope-zzz', prompt: 'fix the flaky login test' }), /Not started: No repo called "nope-zzz"/)
  assert.equal((await prep(x, { action: 'start', repo: 'r1', prompt: 'add a dark mode toggle', engine: 'use codex', effort: 'go hard', worktree: 'none' })).engine, 'codex')
  const cx = await prep(x, { action: 'start', repo: 'r1', prompt: 'add a dark mode toggle', engine: 'codex', effort: 'go hard', model: 'opus', worktree: 'none' })
  assert.deepEqual([cx.effort, cx.model], [undefined, undefined]) // Codex has no effort and its own models
  assert.match(String(cx.notes), /Codex has no effort setting.*Codex picks its own model/)
  registerEngine({ id: 'codex', hint: '', enforcesAsk: true, admit: () => { throw new HttpError(409, 'Codex is not installed.') }, query: (() => { throw new Error('unused') }) as never, isProcess: () => false })
  await assert.rejects(prep(x, { action: 'start', repo: 'r1', prompt: 'fix the flaky login test', engine: 'codex' }), /Not started: Codex is not installed\. Ask the owner whether to use Claude Code instead/) // asked for by name: never swapped silently
  await assert.rejects(prep(x, { action: 'message', prompt: 'x' }), /No session is running|no coding sessions/i) // nothing to talk to
})

t('code start: an unapproved folder on a paired computer raises an Allow card naming that computer, whatever the owner picked', hold, async (x) => {
  const P = '/Users/nate/Desktop/Thesis'
  x.ctx.bridge.hello('mac', { label: 'Nates-MacBook-Pro', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'darwin' }, false)
  x.ctx.bridge.hello('sl', { label: 'sliger-ubuntu', localRoot: '/', supervised: false, localToolPermission: 'always', capabilities: { shell: true, read: true, ls: true, upload: true, download: true, spawn: true }, platform: 'linux' }, false)
  await x.http('/machine', 'PUT', { machineId: 'sl' }) // the owner's dropdown
  x.ctx.bridge.request = (async (f: { type: string; requestId: string; command?: string }, o: { machineId?: string; onFrame?: (e: unknown) => void }) => ({ type: 'control', requestId: f.requestId, event: 'exit', exitCode: o.machineId === 'mac' && (f.command?.startsWith(`test -e '${P}/.git'`) || f.command === `test -d '${P}'`) ? 0 : 1 })) as unknown as typeof x.ctx.bridge.request
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: P, prompt: 'p' }), /Allow card/)
  const d = (cards(x)[0]!.body as { data: { machineId?: string; question: string } }).data
  assert.equal(d.machineId, 'mac')
  assert.equal(d.question, `Let ${x.ctx.agents.get(x.agentId)!.name} open a coding session in ${P} on Nates-MacBook-Pro?`)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.match(await x.call(x.agentId, 'code', { action: 'start', repo: P, machine: 'sliger-ubuntu', prompt: 'p' }), /Not started: .*not a folder/) // an explicit computer is trusted over where the folder is
})
