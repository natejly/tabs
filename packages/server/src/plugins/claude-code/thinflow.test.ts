// The thin coding flow end to end: start -> a faked worker session -> server-measured facts -> one owner notice, then one wake turn for the delegating Bot.
// A real local bare remote stands in for GitHub and a fake `gh` script on PATH answers PR lookups. Nothing here touches a real remote.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { done, Gate, init, installFake, newRec, say, setup, type Step } from './fakesdk.js'
import { fakeGh, fixture, type Fix, type FakeGh } from './gitfix.js'
import { mem } from './memory.js'
import { create, env as runnerEnv, recoverAll, resume, stop } from './runner.js'
import { codeTools } from './tools.js'
import { events, env as clock, sessions, type Rec } from './store.js'

interface X { ctx: Ctx; agentId: string; fix: Fix; gh: FakeGh; sent: unknown[]; notices(): string[]; fakes: ReturnType<typeof installFake>['fakes']; get(id: string): Rec; start(o?: Partial<Parameters<typeof create>[1]>): Promise<Rec> }

/** `ghMode`: 'gh' = the fake gh first on PATH, 'none' = git only (gh is not installed). */
function t(name: string, o: { remote?: boolean; ghMode?: 'gh' | 'none'; signedOut?: boolean; scripts: (box: { gate: Gate }) => Step[][]; model?: string }, fn: (x: X, box: { gate: Gate }) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]))
    const fix = fixture({ remote: o.remote })
    const gh = fakeGh()
    if (o.signedOut) gh.signedOut()
    const restorePath = gh.install(o.ghMode ?? 'gh')
    const box = { gate: new Gate() }
    const real = runnerEnv.report // installFake swaps in a recorder; this test wants the real delivery
    const fake = installFake(o.scripts(box))
    runnerEnv.report = real
    const origLevel = mem.level, origNow = clock.now
    mem.level = () => 50
    clock.now = () => Date.now()
    setup(ctx, fix.repo)
    const agentId = ctx.agents.ensureMain().id
    if (o.model) ctx.agents.update(agentId, { model: o.model })
    const sent: unknown[] = []
    ctx.loop.sendPrompt = (async (r: unknown) => void sent.push(r)) as never // the one wake a finished session may cause (botwake.ts); a restart cut causes none
    try {
      await fn({
        ctx, agentId, fix, gh, sent, fakes: fake.fakes,
        notices: () => ctx.tx.page(agentId, undefined, 50, ctx.agents.get(agentId)!.currentSessionId).flatMap((e) => (e.body.kind === 'notice' ? [e.body.text] : [])),
        get: (id) => sessions(ctx).get(id)!,
        start: async (over = {}) => { const r = await create(ctx, { agentId, source: 'user', origin: 'agent', repoId: 'r1', prompt: 'Add the hello feature', title: 'Add hello', worktree: 'new', ...over }); assert.ok(!('needsConfirmation' in r)); return r as Rec },
      }, box)
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); restorePath(); mem.level = origLevel; clock.now = origNow
      await new Promise((r) => setTimeout(r, 50)) // a measure() still reading git must not outlive the temp dirs
      cleanup(); fix.cleanup(); gh.cleanup()
    }
  })
}

/** What the worker does in its worktree: one commit, optionally pushed. */
const work = (x: X, s: Rec, o: { push?: boolean } = {}): void => {
  fs.writeFileSync(path.join(s.cwd, 'hello.txt'), 'hello\n')
  x.fix.g(s.cwd, 'add', '.'); x.fix.g(s.cwd, 'commit', '-q', '-m', 'add hello')
  if (o.push) x.fix.g(s.cwd, 'push', '-q', '-u', 'origin', s.branch!)
}
const URL7 = 'https://github.com/o/r/pull/7'
const final = (url: string, extra = '') => `${url}\n\nAdded hello.txt.\n\nVerified: read the file back. Not verified: nothing else.${extra}`

t('a worker that pushes and opens a PR: the owner notice has the whole message and the measured facts; phase ready, reviewOn pr', {
  scripts: (b) => [[init(), say('working'), { wait: b.gate.promise }, say(final(URL7, `\n\n${'detail '.repeat(400)}`)), done()]],
}, async (x, b) => {
  const s = await x.start({ authorised: true })
  assert.equal(s.ship?.mode, 'pr')
  assert.equal(s.ship?.authorised, true)
  assert.equal(s.ship?.base, 'origin/main')
  work(x, s, { push: true })
  const pr = { url: URL7, headRefName: s.branch!, statusCheckRollup: [{ status: 'COMPLETED', conclusion: 'SUCCESS' }] }
  x.gh.pr(s.branch!, pr); x.gh.pr(URL7, pr) // gh answers a lookup by the claimed URL or by the branch
  b.gate.open()
  await waitFor(() => x.notices().length === 1, 15_000)
  const [n] = x.notices()
  assert.match(n!, /^Last message from Claude Code on "Add hello"\n/) // the Ready-for-review card carries the facts and the PR; this note only the worker's words
  assert.doesNotMatch(n!, /Measured/)
  assert.match(n!, new RegExp(`PR: ${URL7} \\u00b7 open \\u00b7 checks passed`))
  assert.match(n!, /--- the worker's final message \(its claim, not checked\) ---/)
  assert.ok(n!.includes('detail '.repeat(400)), 'the whole message, not an excerpt')
  const r = x.get(s.id)
  assert.equal(r.phase, 'ready')
  assert.equal(r.result?.reviewOn, 'pr')
  assert.equal(r.result?.pr?.state, 'open')
  assert.equal(r.result?.pr?.checks, 'passed')
  assert.equal(r.result?.claimedPrUrl, URL7)
  assert.equal(r.state, 'idle')
  assert.equal(x.sent.length, 1, 'one wake turn for the delegating Bot')
  assert.equal((x.sent[0] as { initiator: string }).initiator, 'task')
  // the worker was given the contract once, with the exact commands
  const first = (x.fakes[0]!.pushed[0]!.message as { content: string }).content
  assert.match(first, new RegExp(`Work only on branch ${s.branch} in this worktree\\. Commit your work\\.`))
  assert.match(first, new RegExp(`git push -u origin ${s.branch}\` then \`gh pr create --base main --head ${s.branch} --title`))
  assert.equal(x.get(s.id).contractSent, true)
  // the server only ever ran allowlisted gh calls, and never `pr create`
  for (const c of x.gh.calls()) assert.match(c, /^(--version|auth status|pr view \S+ --json )/)
  // the card carries the phase and a message excerpt
  const card = x.ctx.tx.get(s.cardId!)!.body as { data: { phase: string; reviewOn: string; message: string; pr: { url: string } } }
  assert.deepEqual([card.data.phase, card.data.reviewOn, card.data.pr.url], ['ready', 'pr', URL7])
  assert.ok(card.data.message.length <= 1500)
})

t('a worker that claims a PR that gh says does not exist: the notice says so and reviewOn is not pr', {
  scripts: (b) => [[init(), { wait: b.gate.promise }, say(final('https://github.com/o/r/pull/9')), done()]],
}, async (x, b) => {
  const s = await x.start({ authorised: true })
  work(x, s, { push: true }) // pushed, but no PR was ever opened
  b.gate.open()
  await waitFor(() => x.notices().length === 1, 15_000)
  const [n] = x.notices()
  assert.match(n!, /The worker says it opened https:\/\/github\.com\/o\/r\/pull\/9 but no such pull request exists \(checked with gh at \d\d:\d\d UTC\)/)
  const r = x.get(s.id)
  assert.equal(r.result?.reviewOn, 'branch')
  assert.equal(r.result?.pr, undefined)
  assert.equal(r.phase, 'ready')
  assert.doesNotMatch(n!, /PR: https/)
})

t('a claimed PR on a different branch is not taken as this task\'s PR', {
  scripts: (b) => [[init(), { wait: b.gate.promise }, say(final(URL7)), done()]],
}, async (x, b) => {
  const s = await x.start()
  work(x, s, { push: true })
  x.gh.pr(URL7, { url: URL7, headRefName: 'someone-elses-branch' })
  b.gate.open()
  await waitFor(() => x.notices().length === 1, 15_000)
  assert.match(x.notices()[0]!, /is for branch someone-elses-branch, not this task's branch/)
  assert.notEqual(x.get(s.id).result?.reviewOn, 'pr')
})

t('gh cannot be reached: the notice says the claim could not be checked, not that it is false', {
  scripts: (b) => [[init(), { wait: b.gate.promise }, say(final(URL7)), done()]],
}, async (x, b) => {
  const s = await x.start()
  work(x, s, { push: true })
  x.gh.offline()
  b.gate.open()
  await waitFor(() => x.notices().length === 1, 15_000)
  assert.match(x.notices()[0]!, /The worker says it opened .* but could not check for a pull request \(error connecting to api\.github\.com\)/)
  assert.doesNotMatch(x.notices()[0]!, /no such pull request exists/)
})

const SHIP_CASES: { name: string; o: { remote?: boolean; ghMode?: 'gh' | 'none'; signedOut?: boolean }; why: RegExp }[] = [
  { name: 'no remote', o: { remote: false }, why: /There is no origin remote/ },
  { name: 'gh not installed', o: { ghMode: 'none' }, why: /gh is not installed/ },
  { name: 'gh not signed in', o: { signedOut: true }, why: /gh is not signed in/ },
]
for (const c of SHIP_CASES) t(`ship mode branch (${c.name}): the Bot is told at start, the worker is told not to push, and the end names the branch plainly`, {
  ...c.o, scripts: (b) => [[init(), { wait: b.gate.promise }, say('Committed on the task branch. Nothing was pushed.'), done()]],
}, async (x, b) => {
  // the Bot's tool result carries the ship mode and why
  const tool = codeTools.find((d) => d.name === 'code')!
  const out = await tool.run({ action: 'start', repo: 'Repo', prompt: 'Add the hello feature', title: 'Add hello', worktree: 'new' }, { ctx: x.ctx, source: 'user', signal: new AbortController().signal, t: { agent: x.ctx.agents.get(x.agentId)!, tAgentId: x.agentId, tSessionId: 's', mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }, widget: () => '' } as never)
  assert.match(out, /Ships as a branch only \(nothing is pushed\)/)
  assert.match(out, c.why)
  assert.match(out, /you are woken to tell them/)
  const s = sessions(x.ctx).list()[0]!
  assert.equal(s.ship?.mode, 'branch')
  assert.match(s.ship?.why ?? '', c.why)
  assert.ok(events(x.ctx, s.id).some((e) => e.kind === 'note' && /Not pushed: /.test(e.text)), 'a note event records it')
  const first = (x.fakes[0]!.pushed[0]!.message as { content: string }).content
  assert.match(first, /Do not push\. Commit, then end by naming the branch/)
  assert.doesNotMatch(first, /gh pr create/)
  work(x, s)
  b.gate.open()
  await waitFor(() => x.notices().length === 1, 15_000)
  const [n] = x.notices()
  assert.match(n!, c.why)
  assert.match(n!, new RegExp(`the work is on branch ${s.branch} only\\.`))
  assert.doesNotMatch(n!, /Measured/) // the facts are on the Ready-for-review card
  const r = x.get(s.id)
  assert.deepEqual([r.state, r.phase, r.result?.reviewOn, r.error], ['idle', 'ready', 'local', undefined]) // no failure loop
  assert.equal(x.fakes.length, 1, 'nothing restarted the session')
  assert.equal(x.sent.length, 1)
})

for (const [label, model] of [['an API-key Bot', undefined], ['a Claude plan / claude-cli Bot', 'claude-cli:claude-sonnet-5-5']] as const) {
  t(`${label}: the notice is posted and the Bot gets one wake turn (a tainted task turn carrying the worker's words), no extra heads-up`, {
    model, scripts: (b) => [[init(), { wait: b.gate.promise }, say(final(URL7)), done()]],
  }, async (x, b) => {
    const s = await x.start({ authorised: true })
    work(x, s, { push: true })
    x.gh.pr(s.branch!, { url: URL7, headRefName: s.branch! }); x.gh.pr(URL7, { url: URL7, headRefName: s.branch! })
    b.gate.open()
    await waitFor(() => x.notices().length === 1, 15_000)
    await waitFor(() => x.sent.length === 1)
    const w = x.sent[0] as { initiator: string; hidden: boolean; inheritSources: string[]; text: string }
    assert.deepEqual([w.initiator, w.hidden, w.inheritSources.includes('claude-code')], ['task', true, true])
    assert.match(w.text, /Added hello\.txt/)
    assert.equal(x.ctx.agents.get(x.agentId)!.markedUnread, true)
    assert.deepEqual(x.ctx.suggestions.pendingNotices(x.agentId), [])
  })
}

t('restart mid-session: the phase is truthful (not running, not live), the notice is posted once, Resume works', {
  scripts: () => [[init('sdk-r'), say('back')]],
}, async (x) => {
  // the server died while a session was running: the record says running+live, nobody holds it
  const wt = path.join(x.fix.repo, '.claude', 'worktrees', 'cut-1')
  x.fix.g(x.fix.repo, 'worktree', 'add', '-q', '-b', 'cut-1', wt, 'origin/main')
  fs.writeFileSync(path.join(wt, 'a.txt'), 'a\n'); x.fix.g(wt, 'add', '.'); x.fix.g(wt, 'commit', '-q', '-m', 'wip')
  const rec = newRec(x.agentId, wt, { title: 'Cut session', branch: 'cut-1', state: 'running', live: true, phase: 'running', sdkSessionId: 'sdk-old', origin: 'agent', ship: { mode: 'branch', why: 'There is no origin remote', base: 'origin/main' } })
  sessions(x.ctx).put(rec)
  await recoverAll(x.ctx)
  const r = x.get(rec.id)
  assert.deepEqual([r.live, r.state, r.phase], [false, 'idle', 'ready'])
  assert.equal(r.result?.commitsAhead, 1)
  const ns = x.notices()
  assert.equal(ns.length, 1)
  assert.match(ns[0]!, /^Claude Code was interrupted by a server restart on "Cut session" \(Repo \u00b7 cut-1\)\nIts work is kept\. Resume continues it\./)
  assert.match(ns[0]!, /Measured: 1 commit ahead of origin\/main/)
  assert.deepEqual(x.sent, [])
  assert.equal(await resume(x.ctx, rec.id), undefined) // Resume path intact
  await waitFor(() => x.fakes.length === 1)
  assert.equal((x.fakes[0]!.options as { resume?: string }).resume, 'sdk-old')
  assert.equal(x.get(rec.id).phase, 'running')
  await recoverAll(x.ctx) // a second boot with nothing live adds no second notice
})

t('base hygiene: the worktree starts from the freshly fetched origin base, not the stale local checkout', {
  scripts: () => [[init(), say('hi')]],
}, async (x) => {
  const tip = x.fix.advance('newer.txt') // origin/main moves after the clone
  assert.notEqual(x.fix.g(x.fix.repo, 'rev-parse', 'origin/main').trim(), tip, 'the clone is behind')
  const s = await x.start()
  assert.equal(x.fix.g(s.cwd, 'rev-parse', 'HEAD').trim(), tip)
  assert.ok(fs.existsSync(path.join(s.cwd, 'newer.txt')))
  assert.deepEqual([s.ship?.base, s.ship?.baseSha, s.ship?.baseStale], ['origin/main', tip, undefined])
})

t('base hygiene: when the fetch fails the local ref is used and baseStale says so', {
  scripts: () => [[init(), say('hi')]],
}, async (x) => {
  const before = x.fix.g(x.fix.repo, 'rev-parse', 'origin/main').trim()
  fs.renameSync(x.fix.bare, `${x.fix.bare}.gone`) // the remote is unreachable
  const s = await x.start()
  assert.equal(x.fix.g(s.cwd, 'rev-parse', 'HEAD').trim(), before)
  assert.equal(s.ship?.baseStale, true)
  assert.equal(s.ship?.baseSha, before)
  assert.ok(events(x.ctx, s.id).some((e) => e.kind === 'note' && /could not be refreshed from the remote/.test(e.text)))
  fs.renameSync(`${x.fix.bare}.gone`, x.fix.bare)
})

const toolCtx = (x: X) => ({ ctx: x.ctx, source: 'user', signal: new AbortController().signal, t: { agent: x.ctx.agents.get(x.agentId)!, tAgentId: x.agentId, tSessionId: 's', mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const }, widget: () => '' }) as never

t('the start card says what approving it authorises, and only an approved card authorises the push and PR', {
  scripts: () => [[init(), say('a')], [init(), say('b')]],
}, async (x) => {
  const tool = codeTools.find((d) => d.name === 'code')!
  const c = toolCtx(x) as { ctx: Ctx; t: unknown; turn: unknown; signal: AbortSignal }
  const input = await tool.prepare!({ action: 'start', repo: 'Repo', prompt: 'Add the hello feature', title: 'Add hello', worktree: 'new', shipPreview: { mode: 'pr', base: 'origin/evil' } }, c as never)
  assert.match(String(input.branch), /^add-hello-[0-9a-f]{4}$/)
  assert.deepEqual(input.shipPreview, { mode: 'pr', base: 'origin/main' }, 'the model cannot write the preview')
  const summary = tool.summary(input)
  assert.match(summary, new RegExp(`^Start Claude Code in Repo: Add hello\\. It may push its own task branch \\(${input.branch}\\) and open a pull request into origin/main\\. Nothing else is pushed\\.$`))
  assert.match(tool.detail!(input), /It may push its own task branch/)
  assert.doesNotMatch(tool.detail!(input), /shipPreview/)
  // no approved() call (a standing or skipped approval, no card): not authorised
  const a = /session (\S+)/.exec(await tool.run(input, toolCtx(x)))![1]!
  assert.equal(x.get(a).ship?.mode, 'pr')
  assert.equal(x.get(a).ship?.authorised, undefined)
  // the owner approved the card: authorised, once
  const input2 = await tool.prepare!({ action: 'start', repo: 'Repo', prompt: 'Second', title: 'Second', worktree: 'new' }, c as never)
  tool.approved!(input2, { ctx: x.ctx, t: c.t, turn: c.turn, always: false } as never)
  const b = /session (\S+)/.exec(await tool.run(input2, toolCtx(x)))![1]!
  assert.equal(x.get(b).ship?.authorised, true)
})

t('the start card for a repo that cannot open a PR says it pushes nothing', { remote: false, scripts: () => [] }, async (x) => {
  const tool = codeTools.find((d) => d.name === 'code')!
  const input = await tool.prepare!({ action: 'start', repo: 'Repo', prompt: 'Add it', title: 'Add it', worktree: 'new' }, toolCtx(x))
  assert.match(tool.summary(input), /It works on its own task branch \(add-it-[0-9a-f]{4}\) and pushes nothing: There is no origin remote\./)
})
