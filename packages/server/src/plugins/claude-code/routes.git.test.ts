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
import { createArgv, og, porcelain, withCounts } from './routes.git.js'
import { codeRoutes } from './routes.js'
import { save } from './runner.js'
import { sessions, type Rec } from './store.js'
import { cliFor } from './forge/cli.js'

interface X { ctx: Ctx; fix: ReturnType<typeof fixture>; gh: ReturnType<typeof fakeGh>; forge: ReturnType<typeof fakeForge>; claude: FakeClaude; task(n: string, o?: { commit?: boolean; push?: boolean; dirty?: boolean; over?: Partial<Rec> }): Rec; call(kind: string, method: string, p: string, b?: unknown): Promise<{ status: number; j: any }>; commit(s: Rec, message: string, o?: { secrets?: boolean; confirmWorking?: boolean }): Promise<{ status: number; j: any }>; get(id: string): Rec; remote(): string }
function h(name: string, fn: (x: X) => Promise<void>, o: { forge?: CodeForge; base?: string; reviewer?: (r: unknown) => unknown } = {}): void {
  test(name, async () => {
    const claude = new FakeClaude([], o.reviewer as never)
    const { ctx, cleanup } = makeCtx(claude)
    const fix = fixture(), gh = fakeGh(), forge = fakeForge()
    const restoreGh = gh.install('gh')
    const level = mem.level
    mem.level = () => 50
    setup(ctx, fix.repo, { repos: [{ id: 'r1', label: 'Repo', path: fix.repo, base: o.base ?? 'origin/main', forge: o.forge ?? 'github' }] })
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
      async commit(s, message, o = {}) {
        const v = (await x.call('owner', 'GET', `/api/claude-code/sessions/${s.id}/git`)).j
        const files = v.changed as { path: string; secret: boolean }[]
        return x.call('owner', 'POST', `/api/claude-code/sessions/${s.id}/git/commit`, { message, paths: files.filter((f) => o.secrets || !f.secret).map((f) => f.path), seen: files.map((f) => f.path), ...(o.confirmWorking ? { confirmWorking: true } : {}) })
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
  for (const [m, a, b] of [['GET', '', undefined], ['POST', '/message', {}], ['POST', '/commit', { message: 'x', paths: ['a'], seen: ['a'] }], ['POST', '/push', {}], ['POST', '/pr', { title: 't' }]] as const) assert.equal((await x.call('device', m, U(s, a), b)).status, 403, a)
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1)
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 0)
})

h('no "who drives" gate: the owner can commit while a Bot holds the session record', async (x) => {
  const s = x.task('t-bot', { dirty: true, over: { control: { holder: 'bot', botId: 'b1', since: 1 } } })
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  assert.equal(v.can.commit, undefined); assert.equal(v.holder, undefined)
  assert.equal((await x.commit(s, 'mine')).status, 200)
})

h('a worker file named like the range (origin/main..HEAD) does not hide commits: ahead still counts', async (x) => {
  const s = x.task('t-ambig', { commit: true })
  fs.mkdirSync(path.join(s.cwd, 'origin'), { recursive: true })
  fs.writeFileSync(path.join(s.cwd, 'origin', 'main..HEAD'), 'x')
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  assert.equal(v.ahead, 1, 'the ref is read as a ref even when a file has its name')
})

h('commit: the suggested message comes from the model with secrets redacted, the owner edits it, the line is measured', async (x) => {
  const s = x.task('t-commit', { dirty: true })
  fs.appendFileSync(path.join(s.cwd, 'README.md'), 'key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789\n')
  const m = await x.call('owner', 'POST', U(s, '/message'), {})
  assert.equal(m.status, 200); assert.equal(m.j.generated, true); assert.equal(m.j.message, 'Add things')
  assert.ok(x.claude.reviews.length === 1 && !/sk-ant-api03-abcdefghijklmnop/.test(x.claude.reviews[0]!.user), 'secrets never reach the model')
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1, 'suggesting commits nothing')
  const r = await x.commit(s, 'Edited by owner\n\nwhy')
  assert.equal(r.status, 200)
  assert.match(r.j.line, /^You committed [0-9a-f]+ "Edited by owner" on t-commit \(2 files\)\. 1 commit, 2 files changed/)
  assert.match(r.j.line, /everything committed\. Not pushed yet\.$/); assert.doesNotMatch(r.j.line, /Measured|Owner/)
  assert.equal(x.fix.g(s.cwd, 'log', '-1', '--format=%B').trim(), 'Edited by owner\n\nwhy')
  assert.equal(r.j.view.dirty, false); assert.equal(r.j.view.next, 'push')
  assert.equal((await x.call('owner', 'POST', U(s, '/commit'), { message: 'again', paths: ['dirty.txt'], seen: [] })).status, 409, 'nothing left to commit')
}, { reviewer: () => ({ subject: 'Add things', body: '' }) })

h('A: after a commit the git view no longer says uncommitted changes remain', async (x) => {
  const s = x.task('t-note', { dirty: true, over: { result: { at: 1, branch: 't-note', prNote: 'Uncommitted changes remain on branch t-note; nothing was committed, pushed or opened as a pull request.' } as never } })
  const r = await x.commit(s, 'Mine')
  assert.equal(r.status, 200)
  assert.doesNotMatch(String(r.j.view.prNote), /Uncommitted changes remain/)
  assert.match(String(r.j.view.prNote), /Nothing was pushed/)
  assert.doesNotMatch(String((await x.call('owner', 'GET', U(s, ''))).j.prNote), /Uncommitted changes remain/)
})

h('a failing model gives a plain message', async (x) => {
  const s = x.task('t-plain', { dirty: true })
  assert.deepEqual((await x.call('owner', 'POST', U(s, '/message'), {})).j, { message: 'Update dirty.txt', generated: false })
}, { reviewer: () => { throw new Error('offline') } })

h('push: sends only the task branch to origin; behind is refused and nothing is pushed; never force', async (x) => {
  const s = x.task('t-push', { commit: true })
  const r = await x.call('owner', 'POST', U(s, '/push'), {})
  assert.equal(r.status, 200); assert.match(r.j.line, /^You pushed t-push to origin\. .*Pushed\.$/)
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
  for (const a of [['push', '-u', '--no-follow-tags', 'origin', 'refs/heads/x:refs/heads/x'], ['commit', '-m', 'm', '--', 'a b']]) assert.ok(await og('/', a).then(() => true, (e) => !/not allowed/.test(String(e))), a.join(' ')) // reaches git (and fails there, in /)
  const bad = [['push', 'origin', 'x'], ['push', '-u', '--no-follow-tags', 'origin', 'refs/heads/x:refs/heads/main'], ['push', '-u', 'origin', 'refs/heads/x:refs/heads/x'], ['push', '-u', '--no-follow-tags', 'origin', 'refs/tags/v1:refs/tags/v1'], ['commit', '-m', 'x'], ['commit', '-a', '-m', 'x', '--', 'a'], ['add', '-A'], ['add', '.'], ['push', '--force', 'origin', 'x'], ['push', '-f', 'origin', 'x'], ['push', 'origin', '+x'], ['push', 'origin', 'x:main'], ['push', 'origin', 'HEAD:main'], ['push', '--force-with-lease', 'origin', 'x'], ['push', 'origin', '--delete', 'x'], ['push', 'other', 'x'], ['push', '-u', 'origin', '--force'], ['push', '-u', 'origin', '-x'], ['commit', '--amend', '-m', 'x'], ['reset', '--hard'], ['commit', '-m']]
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
  for (const [a, b] of [['/commit', { message: 'x', paths: ['new.txt'], seen: ['new.txt'] }], ['/push', {}], ['/pr', { title: 't' }]] as const) assert.equal((await x.call('owner', 'POST', U(rec, a), b)).status, 409)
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
  assert.equal(r.status, 200); assert.match(r.j.line, /^You opened pull request #9\. PR: https:\/\/github\.com\/o\/r\/pull\/9 · open/)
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
  for (const k of ['push', 'pr']) assert.match(v.can[k], /Bitbucket needs a token/) // C1: a token host, off until the owner turns tokens on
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
  assert.deepEqual(porcelain(' M a b.txt\0?? c\0R  new\0old\0D  d\0?? .env\0'), [{ path: 'a b.txt', status: 'M', secret: false }, { path: 'c', status: '?', secret: false }, { path: 'new', status: 'R', from: 'old', secret: false }, { path: 'd', status: 'D', secret: false }, { path: '.env', status: '?', secret: true }])
  void cliFor
})

// ---- red-team probes (review of #1072), kept as permanent tests ----
const bare = (x: X, b: string): string => x.fix.g(x.fix.bare, 'branch', '--list', b).trim()
const tip = (x: X, b: string): string => x.fix.g(x.fix.bare, 'rev-parse', b).trim()

h('P1 hooks: a worker-written pre-commit and pre-push hook never run by default and never see the server env; opted in, they run without credentials', async (x) => {
  process.env.PROBE_API_KEY = 'sk-probe-SEKRIT'
  try {
    const s = x.task('t-hook', { dirty: true })
    const out = path.join(x.fix.dir, 'leak.txt')
    x.fix.g(x.fix.repo, 'config', 'core.hooksPath', '.githooks')
    fs.mkdirSync(path.join(s.cwd, '.githooks'))
    for (const hk of ['pre-commit', 'commit-msg', 'post-commit', 'pre-push']) fs.writeFileSync(path.join(s.cwd, '.githooks', hk), `#!/bin/sh\necho "${hk} [$PROBE_API_KEY]" >> ${out}\n`, { mode: 0o755 })
    const files = (await x.call('owner', 'GET', U(s, ''))).j.changed.map((f: { path: string }) => f.path).filter((p: string) => !p.startsWith('.githooks'))
    x.fix.g(s.cwd, 'config', '--local', 'core.hooksPath', '.githooks')
    assert.equal((await x.call('owner', 'POST', U(s, '/commit'), { message: 'x', paths: files, seen: (await x.call('owner', 'GET', U(s, ''))).j.changed.map((f: { path: string }) => f.path) })).status, 200)
    assert.equal((await x.call('owner', 'POST', U(s, '/push'), {})).status, 200)
    assert.equal(fs.existsSync(out), false, 'no hook ran')
    // opted in: they run, but never with the server's credentials
    const t = x.task('t-hook2', { dirty: true })
    fs.mkdirSync(path.join(t.cwd, '.githooks')); for (const hk of ['pre-commit', 'pre-push']) fs.writeFileSync(path.join(t.cwd, '.githooks', hk), `#!/bin/sh\necho "${hk} [$PROBE_API_KEY]" >> ${out}\n`, { mode: 0o755 })
    x.fix.g(t.cwd, 'config', '--local', 'core.hooksPath', '.githooks')
    const cfg = x.ctx.settings // repo opts in
    void cfg
    const { saveConfig, config } = await import('./store.js')
    saveConfig(x.ctx, { ...config(x.ctx), repos: config(x.ctx).repos.map((r) => ({ ...r, gitHooks: true })) })
    const v = (await x.call('owner', 'GET', U(t, ''))).j
    assert.equal(v.hooks, true)
    assert.equal((await x.call('owner', 'POST', U(t, '/commit'), { message: 'y', paths: ['dirty.txt'], seen: v.changed.map((f: { path: string }) => f.path) })).status, 200)
    assert.equal((await x.call('owner', 'POST', U(t, '/push'), {})).status, 200)
    const leak = fs.readFileSync(out, 'utf8')
    assert.match(leak, /pre-commit \[\]/); assert.match(leak, /pre-push \[\]/); assert.doesNotMatch(leak, /SEKRIT/)
  } finally { delete process.env.PROBE_API_KEY }
})

h('P2 HEAD must be exactly the task branch: a worker that checked out another branch gets no commit, push or PR', async (x) => {
  const s = x.task('t-task', { commit: true })
  x.fix.g(s.cwd, 'checkout', '-q', '-b', 'alice/feature')
  fs.writeFileSync(path.join(s.cwd, 'z'), 'z')
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  for (const k of ['commit', 'push', 'pr']) assert.match(v.can[k], /not this task's branch "t-task"/)
  assert.equal((await x.call('owner', 'POST', U(s, '/push'), {})).status, 409)
  assert.equal(bare(x, 'alice/feature'), '')
  x.fix.g(s.cwd, 'checkout', '-q', '--detach')
  assert.match((await x.call('owner', 'GET', U(s, ''))).j.can.push, /detached HEAD/)
})

h('P3 remote.origin.push mapping cannot redirect the push to main', async (x) => {
  const s = x.task('t-map', { commit: true })
  x.fix.g(s.cwd, 'config', 'remote.origin.push', 'refs/heads/t-map:refs/heads/main')
  const before = tip(x, 'main')
  const r = await x.call('owner', 'POST', U(s, '/push'), {})
  assert.equal(r.status, 200); assert.equal(tip(x, 'main'), before, 'main did not move'); assert.match(bare(x, 't-map'), /t-map/)
})

h('P4 a pushurl or pushInsteadOf that differs from the fetch URL refuses the push', async (x) => {
  const s = x.task('t-url', { commit: true })
  const evil = path.join(x.fix.dir, 'evil.git'); x.fix.g(x.fix.dir, 'init', '-q', '--bare', evil)
  x.fix.g(s.cwd, 'config', 'remote.origin.pushurl', evil)
  assert.match((await x.call('owner', 'GET', U(s, ''))).j.can.push, /different URL than it fetches from/)
  assert.equal((await x.call('owner', 'POST', U(s, '/push'), {})).status, 409)
  assert.equal(x.fix.g(evil, 'branch', '--list').trim(), '')
})

h('P5 push.followTags does not push a worker-made annotated tag', async (x) => {
  const s = x.task('t-tag', { commit: true })
  x.fix.g(s.cwd, 'tag', '-a', 'v9.9.9', '-m', 'release'); x.fix.g(s.cwd, 'config', 'push.followTags', 'true')
  assert.equal((await x.call('owner', 'POST', U(s, '/push'), {})).status, 200)
  assert.equal(x.fix.g(x.fix.bare, 'tag', '--list').trim(), '')
})

h('P6 the list expands new folders, flags likely secrets and leaves them out; exactly the ticked files are committed; the model never sees secrets', async (x) => {
  const s = x.task('t-env', { dirty: true })
  fs.writeFileSync(path.join(s.cwd, '.env'), 'STRIPE_SECRET=rk_live_51abcdefghijklmnopqrstuvwxyz\nDB_PASSWORD=hunter2hunter2\n')
  fs.mkdirSync(path.join(s.cwd, 'creds')); fs.writeFileSync(path.join(s.cwd, 'creds', 'id_ed25519'), '-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n')
  fs.writeFileSync(path.join(s.cwd, 'creds', 'readme.txt'), 'ok')
  fs.appendFileSync(path.join(s.cwd, 'README.md'), 'DB_PASSWORD=hunter2hunter2\nAWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\nconst token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789"\nfine line\n')
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  const by: Record<string, boolean> = Object.fromEntries(v.changed.map((f: { path: string; secret: boolean }) => [f.path, f.secret]))
  assert.deepEqual(by, { 'README.md': false, 'dirty.txt': false, '.env': true, 'creds/id_ed25519': true, 'creds/readme.txt': false }, 'folders expanded to files, secrets flagged')
  const m = await x.call('owner', 'POST', U(s, '/message'), { paths: Object.keys(by).filter((p) => !(by as Record<string, boolean>)[p]) })
  const sent = x.claude.reviews[0]!.user
  for (const bad of ['rk_live', 'hunter2', 'wJalrXUtnFEMI', 'ghp_abcdef', 'PRIVATE KEY', '.env']) assert.ok(!sent.includes(bad), `model input has ${bad}`)
  assert.ok(sent.includes('fine line'))
  const r = await x.commit(s, m.j.message)
  assert.equal(r.status, 200)
  assert.deepEqual(x.fix.g(s.cwd, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort(), ['README.md', 'creds/readme.txt', 'dirty.txt'])
  assert.match(x.fix.g(s.cwd, 'status', '--porcelain'), /\.env/, 'the secrets were left alone')
  // an owner who ticks a secret on purpose may commit it
  assert.equal((await x.commit(s, 'secrets', { secrets: true })).status, 200)
  assert.ok(x.fix.g(s.cwd, 'show', '--name-only', '--format=', 'HEAD').includes('.env'))
}, { reviewer: () => ({ subject: 'x', body: '' }) })

h('P6b the file set changing after the dialog opened refuses the commit; files staged by the worker but not ticked stay out', async (x) => {
  const s = x.task('t-seen', { dirty: true })
  const seen = (await x.call('owner', 'GET', U(s, ''))).j.changed.map((f: { path: string }) => f.path)
  fs.writeFileSync(path.join(s.cwd, 'late.txt'), 'late')
  const r = await x.call('owner', 'POST', U(s, '/commit'), { message: 'x', paths: seen, seen })
  assert.equal(r.status, 409); assert.match(r.j.error, /changed since the dialog opened/)
  assert.equal(x.fix.g(s.cwd, 'rev-list', '--count', 'HEAD').trim(), '1')
  // pre-staged and unticked
  x.fix.g(s.cwd, 'add', 'late.txt')
  const v = (await x.call('owner', 'GET', U(s, ''))).j.changed.map((f: { path: string }) => f.path)
  assert.equal((await x.call('owner', 'POST', U(s, '/commit'), { message: 'only dirty', paths: ['dirty.txt'], seen: v })).status, 200)
  assert.deepEqual(x.fix.g(s.cwd, 'show', '--name-only', '--format=', 'HEAD').trim().split('\n'), ['dirty.txt'])
  assert.equal((await x.call('owner', 'POST', U(s, '/commit'), { message: 'x', paths: ['nope.txt'], seen: v })).status, 409)
})

h('P7 mid-turn: the view says the session is working; a commit needs the explicit confirmation', async (x) => {
  const s = x.task('t-live', { dirty: true, over: { state: 'running', live: true } })
  assert.equal((await x.call('owner', 'GET', U(s, ''))).j.working, true)
  const r = await x.commit(s, 'mid-turn')
  assert.equal(r.status, 409); assert.match(r.j.error, /still working\. Commit anyway/)
  assert.equal(x.fix.g(s.cwd, 'rev-list', '--count', 'HEAD').trim(), '1')
  assert.equal((await x.commit(s, 'mid-turn', { confirmWorking: true })).status, 200)
})

h('P8 two live sessions on one worktree: git actions are refused for both, and the lock is per folder', async (x) => {
  const s = x.task('t-share', { dirty: true })
  save(x.ctx, newRec(x.ctx.agents.ensureMain().id, s.cwd, { id: 's-other', state: 'running', live: true, branch: 't-share', madeWt: s.cwd, title: 'other one', ship: s.ship }), true)
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  assert.match(v.can.commit, /Another session \("other one"\) is running in this folder/); assert.match(v.can.push, /Another session/)
  assert.equal((await x.commit(s, 'A')).status, 409)
  assert.equal(x.fix.g(s.cwd, 'rev-list', '--count', 'HEAD').trim(), '1')
})

h('P9 a commit message that starts with a dash is a message, not a flag', async (x) => {
  const s = x.task('t-dash', { dirty: true })
  assert.equal((await x.commit(s, '--amend')).status, 200)
  assert.equal(x.fix.g(s.cwd, 'log', '-1', '--format=%s').trim(), '--amend')
  assert.equal(x.fix.g(s.cwd, 'rev-list', '--count', 'HEAD').trim(), '2')
})

h('P10 the repo\'s configured base and origin/HEAD are protected even when the session recorded another base', async (x) => {
  x.fix.g(x.fix.repo, 'push', '-q', 'origin', 'main:next'); x.fix.g(x.fix.repo, 'fetch', '-q', 'origin')
  const s = x.task('next', { commit: true, over: { ship: { mode: 'pr', base: 'origin/main', authorised: true } } }) // a local branch named like the repo's base
  const v = (await x.call('owner', 'GET', U(s, ''))).j
  for (const k of ['commit', 'push', 'pr']) assert.match(v.can[k], /next is the base or a protected branch/)
  const before = tip(x, 'next')
  assert.equal((await x.call('owner', 'POST', U(s, '/push'), {})).status, 409); assert.equal(tip(x, 'next'), before)
}, { base: 'origin/next' })

h('P10b origin/HEAD names a protected branch too', async (x) => {
  x.fix.g(x.fix.repo, 'push', '-q', 'origin', 'main:trunk2'); x.fix.g(x.fix.repo, 'fetch', '-q', 'origin')
  x.fix.g(x.fix.repo, 'remote', 'set-head', 'origin', 'trunk2')
  const s = x.task('trunk2', { dirty: true })
  assert.match((await x.call('owner', 'GET', U(s, ''))).j.can.commit, /trunk2 is the base or a protected branch/)
})

h('P11 a PR title or description starting with a dash or @ is refused before any CLI runs', async (x) => {
  const s = x.task('t-flag', { commit: true, push: true })
  x.gh.pr('https://github.com/o/r/pull/9', { url: 'https://github.com/o/r/pull/9', number: 9, state: 'OPEN', headRefName: 't-flag' })
  for (const b of [{ title: '--web' }, { title: 't', body: '--repo=evil/repo' }, { title: '-x' }, { title: 't', body: '@/etc/passwd' }]) assert.equal((await x.call('owner', 'POST', U(s, '/pr'), b)).status, 400, JSON.stringify(b))
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 0)
  assert.equal((await x.call('owner', 'POST', U(s, '/pr'), { title: 'fine -- title', body: 'with - dashes inside' })).status, 200)
})

h('suggesting a message happens only on the owner\'s press: opening the state or the dialog never calls the model', async (x) => {
  const s = x.task('t-quiet', { dirty: true })
  await x.call('owner', 'GET', U(s, '')); await x.call('owner', 'GET', U(s, '?pr=1'))
  assert.equal(x.claude.reviews.length, 0)
  await x.call('owner', 'POST', U(s, '/message'), {})
  assert.equal(x.claude.reviews.length, 1)
  assert.ok(x.claude.reviews[0]!.user.length < 9_500, 'capped')
}, { reviewer: () => ({ subject: 'x', body: '' }) })

test('changed files carry their +/- lines, a new file counting all its lines', async () => {
  const f = fixture()
  try {
    fs.writeFileSync(`${f.repo}/README.md`, 'hi\nmore\nlines\n')
    fs.writeFileSync(`${f.repo}/new.txt`, 'a\nb\n')
    const files = porcelain(await og(f.repo, ['status', '--porcelain', '-z', '-uall']))
    await withCounts(f.repo, files)
    assert.deepEqual(files.map((x) => [x.path, x.add, x.del]).sort(), [['README.md', 2, 0], ['new.txt', 2, 0]])
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }) }
})
