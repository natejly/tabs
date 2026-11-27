import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { wakeBots } from './botwake.js'
import { clashOf } from './control.js'
import { Gate, init, installFake, newRec, type Step } from './fakesdk.js'
import { mem } from './memory.js'
import { liveRec, recoverQuick, startSession, steer, stop } from './runner.js'
import { DEFAULT_CONFIG, events, saveConfig, sessions, type Rec } from './store.js'

const devPlugin: PluginManifest = { id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true, principal: (_c, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined) }
const g = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' })
const hold = (): Step[][] => [[init(), { wait: new Gate().promise }]]

function t(name: string, fn: (x: { ctx: Ctx; repo: string; bot: string; api(m: string, p: string, b?: unknown, tok?: string): Promise<Response> }) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sd-repo-')))
    g(repo, 'init', '-q', '-b', 'main'); g(repo, 'commit', '-q', '--allow-empty', '-m', 'init')
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'Repo', path: repo, base: 'main' }] })
    storeKey(ctx, 'anthropic', 'sk-ant-test-1234')
    const fake = installFake(hold())
    const orig = mem.level
    mem.level = () => 50
    const app = createApp(ctx, 'tok')
    try { await fn({ ctx, repo, bot: ctx.agents.ensureMain().id, api: async (m, p, b, tok = "tok") => app.request(`/api/claude-code${p}`, { method: m, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: b === undefined ? undefined : JSON.stringify(b) }) }) } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = orig; cleanup(); fs.rmSync(repo, { recursive: true, force: true })
    }
  })
}
const put = (x: { ctx: Ctx; repo: string; bot: string }, over: Partial<Rec> = {}): Rec => { const r = newRec(x.bot, x.repo, { state: 'idle', phase: 'ready', ...over }); sessions(x.ctx).put(r); return r }

t('A1: a delegated child wakes no Bot; the same record without delegatedBy does', async (x) => {
  const base = { origin: 'agent' as const, source: 'agent' as const }
  const sent: string[] = []
  ;(x.ctx.loop as { sendPrompt: unknown }).sendPrompt = async (o: { agentId: string }) => void sent.push(o.agentId) // no real Bot turn
  assert.deepEqual(wakeBots(x.ctx, put(x, { ...base, delegatedBy: 'parent' }), 'finished'), [])
  assert.deepEqual(sent, [])
  assert.deepEqual(wakeBots(x.ctx, put(x, base), 'finished'), [x.bot])
  assert.deepEqual(sent, [x.bot])
})

t('B1: a record left queued and not live is settled to idle at boot (Resume restarts it) and stops holding its worktree; a missing continuedOn is back-filled', async (x) => {
  const ghost = put(x, { state: 'queued', live: false, phase: 'running', cwd: path.join(x.repo, 'wt') })
  assert.match(clashOf(x.ctx, undefined, ghost.cwd, undefined) ?? '', /already has a running session/)
  const from = put(x, { title: 'Old' }), to = put(x, { title: 'New', engine: 'codex', continuedFrom: { sessionId: from.id, engine: 'claude-code', title: 'Old', at: 1 } as never })
  recoverQuick(x.ctx)
  const s = sessions(x.ctx).get(ghost.id)!
  assert.equal(s.state, 'idle'); assert.equal(s.live, false)
  assert.ok(events(x.ctx, ghost.id, 0, 50).some((e) => e.kind === 'note' && e.text === 'Server restarted; Resume continues it'))
  assert.equal(clashOf(x.ctx, undefined, ghost.cwd, undefined), undefined)
  assert.deepEqual([sessions(x.ctx).get(from.id)!.continuedOn?.sessionId, sessions(x.ctx).get(from.id)!.continuedOn?.engine], [to.id, 'codex'])
})

t('B2: deleting a session is owner only', async (x) => {
  const s = put(x)
  assert.equal((await x.api('DELETE', `/sessions/${s.id}`, undefined, 'dev-tok')).status, 403)
  assert.ok(sessions(x.ctx).get(s.id))
  assert.equal((await x.api('DELETE', `/sessions/${s.id}`)).status, 200)
  assert.equal(sessions(x.ctx).get(s.id), undefined)
})

t('B3: a follow-up as long as a start prompt (50,000) is accepted by the schema; more is not', async (x) => {
  const s = put(x)
  assert.notEqual((await x.api('POST', `/sessions/${s.id}/send`, { text: 'x'.repeat(50_000) })).status, 400)
  assert.equal((await x.api('POST', `/sessions/${s.id}/send`, { text: 'x'.repeat(50_001) })).status, 400)
})

t('B4: rename is owner only, trims to one line of 1 to 200 characters, and updates the live record', async (x) => {
  const s = put(x, { title: 'Old' })
  assert.equal((await x.api('PATCH', `/sessions/${s.id}`, { title: 'Nope' }, 'dev-tok')).status, 403)
  for (const bad of ['', '   ', 'x'.repeat(201)]) assert.equal((await x.api('PATCH', `/sessions/${s.id}`, { title: bad })).status, 400, JSON.stringify(bad.length))
  const r = await x.api('PATCH', `/sessions/${s.id}`, { title: '  New\n  name  ' })
  assert.deepEqual(await r.json(), { title: 'New name' })
  assert.equal(sessions(x.ctx).get(s.id)!.title, 'New name')
  assert.equal((await x.api('PATCH', '/sessions/nope', { title: 'a' })).status, 404)
  const live = newRec(x.bot, x.repo, { origin: 'user' })
  await startSession(x.ctx, live)
  await x.api('PATCH', `/sessions/${live.id}`, { title: 'Live one' })
  assert.equal(liveRec(x.ctx, live.id)!.title, 'Live one')
  assert.equal(sessions(x.ctx).get(live.id)!.title, 'Live one')
})

t('B5: lineage names the parent on a helper and the helpers on a parent', async (x) => {
  const p = put(x, { title: 'Parent', engine: 'codex' }), c = put(x, { title: 'Helper', delegatedBy: p.id, origin: 'agent', phase: 'ready' })
  const kid = (await (await x.api('GET', `/sessions/${c.id}/lineage`)).json() as { items: Record<string, unknown>[] }).items.find((i) => i.relation === 'Delegated by')!
  assert.deepEqual([kid.id, kid.title, kid.engine, kid.state], [p.id, 'Parent', 'codex', 'idle'])
  const mine = (await (await x.api('GET', `/sessions/${p.id}/lineage`)).json() as { items: Record<string, unknown>[] }).items.find((i) => i.relation === 'Helper')!
  assert.deepEqual([mine.id, mine.title, mine.engine, mine.phase, mine.live], [c.id, 'Helper', 'claude-code', 'ready', false])
  assert.equal((await x.api('GET', `/sessions/${p.id}/lineage`, undefined, 'dev-tok')).status, 403)
})

t('B6: the single-session GET carries the real count of held messages; the list and the record do not', async (x) => {
  const r = newRec(x.bot, x.repo, { origin: 'user' })
  await startSession(x.ctx, r)
  const one = async () => (await (await x.api('GET', `/sessions/${r.id}`)).json() as { queued?: number }).queued
  assert.equal(await one(), 0)
  await steer(x.ctx, r.id, 'later', 'next'); await steer(x.ctx, r.id, 'and later', 'next')
  assert.equal(await one(), 2)
  assert.ok(!('queued' in sessions(x.ctx).get(r.id)!))
  assert.ok(!(await (await x.api('GET', '/sessions')).json() as Record<string, unknown>[]).some((s) => 'queued' in s))
})
