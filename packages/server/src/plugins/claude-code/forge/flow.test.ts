// A coding session started on a repo whose origin is not GitHub: the repo's forge setting reaches the ship record, the worker's brief and the pre-authorisation.
// Origin stays a local bare repo (no network); a fake glab and tea answer. Nothing here touches a real forge.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Hono } from 'hono'
import type { CodeForge } from '@boathouse/protocol'
import { FakeClaude, makeCtx, waitFor } from '../../../testutil.js'
import { done, init, installFake, say, setup } from '../fakesdk.js'
import { fixture } from '../gitfix.js'
import { mem } from '../memory.js'
import { sessionRoutes } from '../routes.sessions.js'
import { create, env as runnerEnv, stop } from '../runner.js'
import { shipAllowed } from '../ship.js'
import { config, env as clock, sessions, type Rec } from '../store.js'
import { fakeForge } from './fakeforge.js'

async function run(forge: CodeForge | undefined, mode: 'all' | 'none', fn: (x: { start(): Promise<Rec>; fakes: ReturnType<typeof installFake>['fakes'] }) => Promise<void>): Promise<void> {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const fix = fixture(), f = fakeForge(), restorePath = f.install(mode) // never the real PATH's gh: 'none' leaves git only
  const real = runnerEnv.report
  const fake = installFake([[init(), say('ok'), done()]])
  runnerEnv.report = real
  const origLevel = mem.level, origNow = clock.now
  mem.level = () => 50; clock.now = () => Date.now()
  setup(ctx, fix.repo, { repos: [{ id: 'r1', label: 'Repo', path: fix.repo, base: 'origin/main', ...(forge ? { forge } : {}) }] })
  const agentId = ctx.agents.ensureMain().id
  ctx.loop.sendPrompt = (async () => {}) as never
  try {
    await fn({ fakes: fake.fakes, start: async () => { const r = await create(ctx, { agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'Add the hello feature', title: 'Add hello', authorised: true }); assert.ok(!('needsConfirmation' in r)); return r as Rec } })
  } finally {
    for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
    fake.restore(); restorePath(); mem.level = origLevel; clock.now = origNow
    await new Promise((r) => setTimeout(r, 50))
    cleanup(); fix.cleanup(); f.cleanup()
  }
}

test('a GitLab-set repo: ship record carries the forge, the brief names glab, and only glab mr create and a push are pre-authorised', async () => {
  await run('gitlab', 'all', async (x) => {
    const s = await x.start()
    assert.equal(s.ship?.mode, 'pr'); assert.equal(s.ship?.forge, 'gitlab'); assert.equal(s.ship?.authorised, true)
    await waitFor(() => x.fakes[0]?.pushed.length === 1, 15_000)
    const first = (x.fakes[0]!.pushed[0]!.message as { content: string }).content
    assert.match(first, new RegExp(`git push -u origin ${s.branch}\` then \`glab mr create --target-branch main --source-branch ${s.branch} --title '<short title>' --description '<summary>' --yes\``))
    assert.doesNotMatch(first, /gh pr create/)
    const rec = { cwd: s.cwd, branch: s.branch, ship: s.ship }
    assert.ok(shipAllowed(rec, 'Bash', { command: `git push -u origin ${s.branch}` }))
    assert.ok(shipAllowed(rec, 'Bash', { command: `glab mr create --target-branch main --source-branch ${s.branch} --title 'x' --description 'y' --yes` }))
    for (const c of [`gh pr create --base main --head ${s.branch}`, 'glab mr merge 1', `glab mr create --target-branch main --source-branch ${s.branch} --squash-before-merge`]) assert.equal(shipAllowed(rec, 'Bash', { command: c }), false, c)
  })
})

test('a repo with no forge setting and a plain origin behaves as GitHub: no forge on the record, plain gh words', async () => {
  // PATH holds git only (the real gh is never run), so the ship ends on the branch with gh's own words, exactly as before forges
  await run(undefined, 'none', async (x) => {
    const s = await x.start()
    assert.equal(s.ship?.forge, undefined); assert.equal(s.ship?.mode, 'branch'); assert.equal(s.ship?.why, 'gh is not installed')
  })
})

test('the repo setting is saved from the owner route as a known kind only, and an unknown kind is refused', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const fix = fixture()
  try {
    setup(ctx, fix.repo)
    const app = new Hono()
    app.use('*', async (c, next) => { (c as unknown as { set(k: string, v: unknown): void }).set('principal', { kind: 'owner' }); await next() })
    app.onError((e, c) => c.json({ error: String(e) }, ((e as { status?: number }).status ?? 500) as 400))
    sessionRoutes(app, ctx)
    const put = (forge: unknown) => app.request('/api/claude-code/config', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...config(ctx), repos: [{ ...config(ctx).repos[0], forge }] }) })
    assert.equal((await put('gitlab')).status, 200)
    assert.equal(config(ctx).repos[0]!.forge, 'gitlab')
    assert.equal((await put('svn')).status, 400)
    assert.equal(config(ctx).repos[0]!.forge, 'gitlab')
    assert.equal((await put(undefined)).status, 200)
    assert.equal(config(ctx).repos[0]!.forge, undefined)
  } finally { cleanup(); fix.cleanup() }
})
