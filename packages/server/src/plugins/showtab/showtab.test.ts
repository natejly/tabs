import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { StageOpen } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { EXTRA_READS, extraTools } from '../claude-code/sessiontools.js'
import { callExtra } from '../claude-code/sessiontools.js'
import { sessions, type Rec } from '../claude-code/store.js'
import { relIn } from './open.js'

function rig() {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const agent = ctx.agents.ensureMain(), sent: StageOpen[] = []
  ctx.hub.subscribe((ch, p) => { if (ch === 'stageopen') sent.push(p as StageOpen) })
  const call = (input: Record<string, unknown>, id = agent.id, source = 'user') => {
    const a = ctx.agents.get(id)!, t = { agent: a, tAgentId: id, tSessionId: a.currentSessionId, mSessionId: a.currentSessionId }
    return Promise.resolve(ctx.plugins.get('showtab')!.tools[0]!.run(input, { ctx, t, turn: { source, tainted: false, quiet: false, sources: new Set() }, signal: new AbortController().signal } as never))
  }
  return { ctx, agentId: agent.id, sent, call, cleanup }
}
const seed = (ctx: Ctx, agentId: string, o: Partial<Rec> = {}): Rec => sessions(ctx).put({ id: 'aaaaaaaa-1', agentId, title: 'Fix login', repoId: 'r1', state: 'ready', live: false, cwd: '/w/fix-login', branch: 'fix-login', files: [], turns: 1, createdAt: 1, updatedAt: 1, ...o } as Rec)

test('a session and its views open for the Bot that has the session, never for another Bot', async () => {
  const x = rig()
  try {
    seed(x.ctx, x.agentId)
    assert.match(String(await x.call({ what: 'diff', ref: 'login' })), /Opened "Diff · Fix login"/)
    await x.call({ what: 'session' })
    await x.call({ what: 'files', path: 'src/a.ts' })
    assert.deepEqual(x.sent.map((s) => [s.kind, s.ref]), [['codeview', 'diff:aaaaaaaa-1'], ['code', 'aaaaaaaa-1'], ['codeview', 'file:aaaaaaaa-1:src/a.ts']])
    await assert.rejects(x.call({ what: 'pull_request' }), /no pull request/)
    await assert.rejects(x.call({ what: 'files', path: '../../etc/passwd' }), /not a file inside/)
    const other = x.ctx.agents.create({ name: 'Other', emoji: 'o' }).id
    await assert.rejects(x.call({ what: 'diff', ref: 'aaaaaaaa-1' }, other), /No session matches/)
    assert.equal(x.sent.length, 3)
  } finally { x.cleanup() }
})

test('a panel by its shown name; nothing outside the list', async () => {
  const x = rig()
  try {
    await x.call({ what: 'panel', ref: 'coding' })
    assert.deepEqual([x.sent[0]!.kind, x.sent[0]!.ref, x.sent[0]!.title], ['pane', 'Sessions', 'Coding'])
    await assert.rejects(x.call({ what: 'panel', ref: 'Context' }), /Panels you can open/)
    await assert.rejects(x.call({ what: 'page', ref: 'nope' }), /No such canvas/)
    await assert.rejects(x.call({ what: 'file', ref: 'nope.md' }))
  } finally { x.cleanup() }
})

test('switch to an open tab, split, and arrange the window', async () => {
  const x = rig()
  try {
    assert.match(String(await x.call({ what: 'open_tab', ref: 'github pulls' })), /Asked the app to switch/)
    await x.call({ what: 'layout', ref: 'Full' })
    assert.match(String(await x.call({ what: 'panel', ref: 'Library', split: true })), /side by side/)
    assert.deepEqual(x.sent.map((s) => [s.kind, s.ref, s.split]), [['find', 'github pulls', undefined], ['layout', 'full', undefined], ['pane', 'Library', true]])
    await assert.rejects(x.call({ what: 'layout', ref: 'sideways' }), /one of chat, split, full/)
    await assert.rejects(x.call({ what: 'open_tab' }), /"ref" is required/)
  } finally { x.cleanup() }
})

test('no tabs from an unattended run, and at most six a minute', async () => {
  const x = rig()
  try {
    await assert.rejects(x.call({ what: 'panel', ref: 'Library' }, x.agentId, 'routine'), /only while the owner/)
    for (let i = 0; i < 6; i++) await x.call({ what: 'panel', ref: 'Library' })
    await assert.rejects(x.call({ what: 'panel', ref: 'Library' }), /6 tabs in the last minute/)
    assert.equal(x.sent.length, 6)
  } finally { x.cleanup() }
})

test('a coding session opens only its own views', async () => {
  const x = rig()
  try {
    const s = seed(x.ctx, x.agentId)
    assert.ok(extraTools().some((t) => t.name === 'show_tab') && EXTRA_READS.includes('show_tab'), 'needs no card')
    assert.ok(!(await callExtra(x.ctx, s, 'show_tab', { what: 'files', path: '/w/fix-login/README.md' })).isError)
    assert.equal(x.sent[0]!.ref, 'file:aaaaaaaa-1:README.md')
    assert.ok((await callExtra(x.ctx, s, 'show_tab', { what: 'panel' })).isError)
    assert.ok((await callExtra(x.ctx, s, 'show_tab', { what: 'files', path: '/etc/passwd' })).isError)
  } finally { x.cleanup() }
})

test('relIn keeps a path inside the folder', () => {
  assert.equal(relIn('/w', 'a/../b.ts'), 'b.ts')
  for (const p of ['..', '.', '/w', '../w2/x', '/etc/passwd']) assert.throws(() => relIn('/w', p), new RegExp('not a file inside'))
})
