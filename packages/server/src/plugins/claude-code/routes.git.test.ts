// The owner's Commit / Push / Open PR routes. A real local bare origin, a fake gh (gitfix.ts) and fake glab/az/tea (forge/fakeforge.mjs) on PATH: nothing here touches a real remote or forge.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { CodeForge } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { fakeForge } from './forge/fakeforge.js'
import { fakeGh, fixture } from './gitfix.js'
import { newRec, setup } from './fakesdk.js'
import { mem } from './memory.js'
import { createArgv, og, porcelain } from './routes.git.js'
import { codeRoutes } from './routes.js'
import { save } from './runner.js'
import { sessions, type Rec } from './store.js'
import { cliFor } from './forge/cli.js'

interface X { ctx: Ctx; fix: ReturnType<typeof fixture>; gh: ReturnType<typeof fakeGh>; forge: ReturnType<typeof fakeForge>; claude: FakeClaude; task(n: string, o?: { commit?: boolean; push?: boolean; dirty?: boolean; over?: Partial<Rec> }): Rec; call(kind: string, method: string, p: string, b?: unknown): Promise<{ status: number; j: any }>; get(id: string): Rec; remote(): string }
function h(name: string, fn: (x: X) => Promise<void>, o: { forge?: CodeForge; reviewer?: (r: unknown) => unknown } = {}): void {
  test(name, async () => {
    const claude = new FakeClaude([], o.reviewer as never)
    const { ctx, cleanup } = makeCtx(claude)
    const fix = fixture(), gh = fakeGh(), forge = fakeForge()
    const restoreGh = gh.install('gh')
    const level = mem.level
    mem.level = () => 50
    setup(ctx, fix.repo, { repos: [{ id: 'r1', label: 'Repo', path: fix.repo, base: 'origin/main', ...(o.forge ? { forge: o.forge } : {}) }] })
    const agentId = ctx.agents.ensureMain().id
    const app = new Hono()
    app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: c.req.header('x-kind') ?? 'owner' }); await next() })
    app.onError((e, c) => c.json({ error: String(e) }, ((e as { status?: number }).status ?? 500) as 404))
    codeRoutes(app, ctx)
    const x: X = {
      ctx, fix, gh, forge, claude,
      get: (id) => sessions(ctx).get(id)!,
      remote: () => fix.g(fix.bare, 'branch', '--list').trim(),
      task(n, t = {}) {
        const wt = path.join(fix.repo, '.claude', 'worktrees', n)
        fix.g(fix.repo, 'worktree', 'add', '-q', '-b', n, wt, 'origin/main')
        if (t.commit) { fs.writeFileSync(path.join(wt, `${n}.txt`), 'x\n'); fix.g(wt, 'add', '.'); fix.g(wt, 'commit', '-q', '-m', n) }
        if (t.push) fix.g(wt, 'push', '-q', '-u', 'origin', n)
        if (t.dirty) fs.writeFileSync(path.join(wt, 'dirty.txt'), 'd\n')
        const rec = newRec(agentId, wt, { id: `s-${n}`, state: 'idle', branch: n, madeWt: wt, title: `Task ${n}`, ship: { mode: 'pr', base: 'origin/main', authorised: true }, ...t.over })
        save(ctx, rec, true)
        return rec
      },
      async call(kind, method, p, b) {
        const r = await app.request(p, { method, headers: { 'content-type': 'application/json', 'x-kind': kind }, ...(b !== undefined ? { body: JSON.stringify(b) } : {}) })
        return { status: r.status, j: await r.json().catch(() => ({})) }
      },
    }
    try { await fn(x) } finally { mem.level = level; restoreGh(); cleanup(); fix.cleanup(); gh.cleanup(); forge.cleanup() }
  })
}
const U = (s: Rec, a: string) => `/api/claude-code/sessions/${s.id}/git${a}`

h('owner only: a paired device gets 403 on the state and on every action, and nothing happens', async (x) => {
  const s = x.task('t-dev', { dirty: true })
  for (const [m, a, b] of [['GET', '', undefined], ['POST', '/message', {}], ['POST', '/commit', { message: 'x' }], ['POST', '/push', {}], ['POST', '/pr', { title: 't' }]] as const) assert.equal((await x.call('device', m, U(s, a), b)).status, 403, a)
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1)
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 0)
})

h('no "who drives" gate: the owner can commit while a Bot holds the session record', async (x) => {
  const s = x.task('t-bot', { dirty: true, over: { control: { holder: 'bot', botId: 'b1', since: 1 } } })
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  assert.equal(v.can.commit, undefined); assert.equal(v.holder, undefined)
  assert.equal((await x.call('owner', 'POST', U(s, '/commit'), { message: 'mine' })).status, 200)
})

h('commit: the suggested message comes from the model with secrets redacted, the owner edits it, the line is measured', async (x) => {
  const s = x.task('t-commit', { dirty: true })
  fs.appendFileSync(path.join(s.cwd, 'README.md'), 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789\n')
  const m = await x.call('owner', 'POST', U(s, '/message'), {})
  assert.equal(m.status, 200); assert.equal(m.j.generated, true); assert.equal(m.j.message, 'Add things')
  assert.ok(x.claude.reviews.length === 1 && !/sk-ant-api03-abcdefghijklmnop/.test(x.claude.reviews[0]!.user), 'secrets never reach the model')
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1, 'suggesting commits nothing')
  const r = await x.call('owner', 'POST', U(s, '/commit'), { message: 'Edited by owner\n\nwhy' })
  assert.equal(r.status, 200)
  assert.match(r.j.line, /^Owner committed [0-9a-f]+ "Edited by owner" on t-commit\. Measured: 1 commit ahead/)
  assert.match(r.j.line, /working tree clean/)
  assert.equal(x.fix.g(s.cwd, 'log', '-1', '--format=%B').trim(), 'Edited by owner\n\nwhy')
  assert.equal(r.j.view.dirty, false); assert.equal(r.j.view.next, 'push')
  assert.equal((await x.call('owner', 'POST', U(s, '/commit'), { message: 'again' })).status, 409, 'nothing left to commit')
}, { reviewer: () => ({ subject: 'Add things', body: '' }) })

h('a failing model gives a plain message', async (x) => {
  const s = x.task('t-plain', { dirty: true })
  assert.deepEqual((await x.call('owner', 'POST', U(s, '/message'), {})).j, { message: 'Update dirty.txt', generated: false })
}, { reviewer: () => { throw new Error('offline') } })

h('push: sends only the task branch to origin; behind is refused and nothing is pushed; never force', async (x) => {
  const s = x.task('t-push', { commit: true })
  const r = await x.call('owner', 'POST', U(s, '/push'), {})
  assert.equal(r.status, 200); assert.match(r.j.line, /^Owner pushed t-push to origin\. Measured: .*pushed/)
  assert.match(x.remote(), /t-push/); assert.doesNotMatch(x.fix.g(x.fix.bare, 'log', '-1', '--format=%s', 'main'), /t-push/)
  assert.equal(r.j.view.next, 'pr')
  assert.equal((await x.call('owner', 'POST', U(s, '/push'), {})).status, 409, 'nothing to push')
  // someone else pushes to the branch: we are behind and diverged
  const other = path.join(x.fix.dir, 'o2')
  x.fix.g(x.fix.dir, 'clone', '-q', '-b', 't-push', x.fix.bare, other); fs.writeFileSync(path.join(other, 'theirs'), 't'); x.fix.g(other, 'add', '.'); x.fix.g(other, 'commit', '-q', '-m', 'theirs'); x.fix.g(other, 'push', '-q')
  fs.writeFileSync(path.join(s.cwd, 'mine'), 'm'); x.fix.g(s.cwd, 'add', '.'); x.fix.g(s.cwd, 'commit', '-q', '-m', 'mine')
  const tip = x.fix.g(x.fix.bare, 'rev-parse', 't-push').trim()
  const v = (await x.call('owner', 'GET', U(s, '?fetch=1'))).j
  assert.equal(v.behind, 1); assert.equal(v.ahead, 1); assert.match(v.can.push, /Behind origin\/t-push by 1 commit\. Pull or rebase first/)
  const b = await x.call('owner', 'POST', U(s, '/push'), {})
  assert.equal(b.status, 409); assert.equal(x.fix.g(x.fix.bare, 'rev-parse', 't-push').trim(), tip, 'the remote branch is untouched')
})

test('og: no force, delete, refspec or other remote can ever reach git', async () => {
  const bad = [['push', '--force', 'origin', 'x'], ['push', '-f', 'origin', 'x'], ['push', 'origin', '+x'], ['push', 'origin', 'x:main'], ['push', 'origin', 'HEAD:main'], ['push', '--force-with-lease', 'origin', 'x'], ['push', 'origin', '--delete', 'x'], ['push', 'other', 'x'], ['push', '-u', 'origin', '--force'], ['push', '-u', 'origin', '-x'], ['commit', '--amend', '-m', 'x'], ['reset', '--hard'], ['commit', '-m']]
  for (const a of bad) await assert.rejects(og('/', a), /not allowed/, a.join(' '))
})

h('the base and protected branches are never committed to or pushed: refused in the plan and nothing runs', async (x) => {
  const wt = x.fix.repo // a checkout on main (not a task branch)
  fs.writeFileSync(path.join(wt, 'new.txt'), 'n')
  const rec = newRec(x.ctx.agents.ensureMain().id, wt, { id: 's-main', state: 'idle', branch: 'main', madeWt: '', title: 'On main', })
  save(x.ctx, rec, true)
  const v = (await x.call('owner', 'GET', U(rec, ''))).j
  for (const k of ['commit', 'push', 'pr']) assert.match(v.can[k], /main is the base or a protected branch/)
  const before = x.fix.g(wt, 'rev-parse', 'HEAD')
  for (const [a, b] of [['/commit', { message: 'x' }], ['/push', {}], ['/pr', { title: 't' }]] as const) assert.equal((await x.call('owner', 'POST', U(rec, a), b)).status, 409)
  assert.equal(x.fix.g(wt, 'rev-parse', 'HEAD'), before); assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 0)
  // a task branch whose name is a protected one is also refused
  const t = x.task('develop', { dirty: true })
  assert.match((await x.call('owner', 'GET', U(t, ''))).j.can.commit, /develop is the base or a protected branch/)
})

h('open PR (GitHub): same ship contract, only gh pr create with the task base and head, checked afterwards; never merge', async (x) => {
  const s = x.task('t-pr', { commit: true, push: true })
  assert.equal((await x.call('owner', 'POST', U(s, '/pr'), { title: '@evil' })).status, 400)
  x.gh.pr('https://github.com/o/r/pull/9', { url: 'https://github.com/o/r/pull/9', number: 9, state: 'OPEN', headRefName: 't-pr' })
  const r = await x.call('owner', 'POST', U(s, '/pr'), { title: 'Add t-pr', body: 'because', draft: true })
  assert.equal(r.status, 200); assert.match(r.j.line, /^Owner opened pull request #9\. PR: https:\/\/github\.com\/o\/r\/pull\/9 · open/)
  const create = x.gh.calls().filter((c) => c.startsWith('pr create'))
  assert.deepEqual(create, ['pr create --base main --head t-pr --title Add t-pr --body because --draft'])
  assert.equal(x.gh.calls().filter((c) => /merge/.test(c)).length, 0)
  assert.equal(x.get(s.id).result?.pr?.number, 9); assert.equal(r.j.view.next, 'view')
  assert.match((await x.call('owner', 'POST', U(s, '/pr'), { title: 'again' })).j.error, /already open/)
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 1)
})

h('open PR: refused until pushed, when gh is signed out, and when the CLI fails (plain reasons, nothing claimed)', async (x) => {
  const s = x.task('t-np', { commit: true })
  assert.match((await x.call('owner', 'POST', U(s, '/pr'), { title: 't' })).j.error, /Push the branch first/)
  x.fix.g(s.cwd, 'push', '-q', '-u', 'origin', 't-np')
  x.gh.signedOut()
  assert.match((await x.call('owner', 'GET', U(s, ''))).j.can.pr, /gh is not signed in/)
  assert.match((await x.call('owner', 'POST', U(s, '/push'), {})).j.error, /gh is not signed in|Nothing to push/)
})
h('open PR: the CLI failing is reported, not hidden', async (x) => {
  const s = x.task('t-fail', { commit: true, push: true })
  fs.writeFileSync(path.join(x.gh.dir, 'createfail'), '')
  const r = await x.call('owner', 'POST', U(s, '/pr'), { title: 't' })
  assert.equal(r.status, 409); assert.match(r.j.error, /pull request was not opened: GraphQL: boom/)
  assert.equal(x.get(s.id).result?.pr, undefined)
})

h('forge selection: GitLab uses glab mr create with its own flags; the unverifiable result is said plainly', async (x) => {
  const restore = x.forge.install('all')
  try {
    const s = x.task('t-gl', { commit: true, push: true })
    const r = await x.call('owner', 'POST', U(s, '/pr'), { title: 'T', body: 'B' })
    assert.equal(r.status, 200)
    const c = x.forge.calls().filter((a) => a[0] === 'glab' && a[1] === 'mr' && a[2] === 'create')
    assert.deepEqual(c, [['glab', 'mr', 'create', '--target-branch', 'main', '--source-branch', 't-gl', '--title', 'T', '--description', 'B', '--yes']])
    assert.match(r.j.line, /^Owner (opened merge request|ran the merge request command)/)
    assert.equal(x.forge.calls().filter((a) => a.includes('merge')).length, 0)
  } finally { restore() }
}, { forge: 'gitlab' })

h('forge selection: Bitbucket shows its plain reason and nothing is pushed or opened', async (x) => {
  const s = x.task('t-bb', { commit: true })
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  assert.equal(v.forge.kind, 'bitbucket')
  for (const k of ['push', 'pr']) assert.match(v.can[k], /Bitbucket has no official command-line tool/)
  assert.equal((await x.call('owner', 'POST', U(s, '/push'), {})).status, 409)
  assert.doesNotMatch(x.remote(), /t-bb/)
}, { forge: 'bitbucket' })

h('an existing checkout (not a task branch we made) can commit but not push', async (x) => {
  const s = x.task('t-co', { dirty: true, over: { madeWt: '' } })
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  assert.equal(v.can.commit, undefined); assert.match(v.can.push, /existing checkout/)
})

test('createArgv builds each forge from its allowlisted shape', () => {
  assert.deepEqual(createArgv('azure', 'main', 'b', 'T', 'B', true), ['az', 'repos', 'pr', 'create', '--detect', 'true', '--target-branch', 'main', '--source-branch', 'b', '--title', 'T', '--description', 'B', '--draft', 'true'])
  assert.deepEqual(createArgv('forgejo', 'main', 'b', 'T', 'B', true), ['tea', 'pulls', 'create', '--base', 'main', '--head', 'b', '--title', 'T', '--description', 'B'])
  assert.equal(createArgv('bitbucket', 'main', 'b', 'T', 'B', false), undefined)
  assert.deepEqual(porcelain(' M a b.txt\0?? c\0R  new\0old\0D  d\0'), [{ path: 'a b.txt', status: 'M' }, { path: 'c', status: '?' }, { path: 'new', status: 'R' }, { path: 'd', status: 'D' }])
  void cliFor
})
