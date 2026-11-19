// `code finish` on an engine whose worker cannot commit or push (Codex): Boathouse does the git itself. A real local bare origin and a fake gh on PATH; nothing touches a real remote or forge.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { SCRATCH_WHY } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { fakeGh, fixture } from './gitfix.js'
import { newRec, setup } from './fakesdk.js'
import { mem } from './memory.js'
import { registerEngine } from './engines.js'
import { save } from './runner.js'
import { sessions, type Rec } from './store.js'

registerEngine({ id: 'codex', hint: '', enforcesAsk: true, shipsItself: false, admit: () => {}, query: (() => { throw new Error('not run') }) as never, isProcess: () => false })
registerEngine({ id: 'opencode', hint: '', enforcesAsk: true, admit: () => {}, query: (() => { throw new Error('not run') }) as never, isProcess: () => false })

interface X { ctx: Ctx; fix: ReturnType<typeof fixture>; gh: ReturnType<typeof fakeGh>; task(n: string, o?: Partial<Rec> & { file?: string; content?: string }): Rec; get(id: string): Rec; remote(): string; prepare(s: Rec): Promise<Record<string, unknown>>; finish(s: Rec, o?: { approval?: boolean }): Promise<string> }
function h(name: string, fn: (x: X) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([], () => ({ subject: 'Add the thing', body: '' }) as never))
    const fix = fixture(), gh = fakeGh()
    const restoreGh = gh.install('gh')
    const level = mem.level
    mem.level = () => 50
    setup(ctx, fix.repo, { repos: [{ id: 'r1', label: 'Repo', path: fix.repo, base: 'origin/main' }] })
    const agent = ctx.agents.ensureMain()
    const tool = ctx.plugins.get('claude-code')!.tools.find((t) => t.name === 'code')!
    const tc = (approval?: boolean) => ({ ctx, source: 'user', signal: new AbortController().signal, authorizedBy: approval ? 'approval' : 'standing', widget: () => '', t: { agent: ctx.agents.get(agent.id)!, tAgentId: agent.id, tSessionId: ctx.agents.get(agent.id)!.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } }) as never
    const x: X = {
      ctx, fix, gh,
      get: (id) => sessions(ctx).get(id)!,
      remote: () => fix.g(fix.bare, 'branch', '--list').trim(),
      task(n, { file = `${n}.txt`, content = 'x\n', ...over } = {}) {
        const wt = path.join(fix.repo, '.claude', 'worktrees', n)
        fix.g(fix.repo, 'worktree', 'add', '-q', '-b', n, wt, 'origin/main')
        fs.mkdirSync(path.dirname(path.join(wt, file)), { recursive: true })
        fs.writeFileSync(path.join(wt, file), content)
        const rec = newRec(agent.id, wt, { id: `s-${n}`, state: 'idle', branch: n, madeWt: wt, title: `Task ${n}`, engine: 'codex', lastText: 'Changed things. Verified: nothing.', ship: { mode: 'pr', base: 'origin/main', authorised: true }, ...over })
        save(ctx, rec, true)
        return rec
      },
      prepare: (s) => tool.prepare!({ action: 'finish', session: s.id }, tc()) as Promise<Record<string, unknown>>,
      finish: (s, o) => tool.run({ action: 'finish', session: s.id }, tc(o?.approval)) as Promise<string>,
    }
    try { await fn(x) } finally { mem.level = level; restoreGh(); cleanup(); fix.cleanup(); gh.cleanup() }
  })
}

h('Codex finish: commit, push the task branch, open the PR through the forge, and record the measured facts', async (x) => {
  const s = x.task('cx-ship')
  x.gh.pr('https://github.com/o/r/pull/9', { url: 'https://github.com/o/r/pull/9', number: 9, state: 'OPEN', headRefName: 'cx-ship' })
  assert.equal((await x.prepare(s))._push, undefined, 'the start card authorised the push: no card')
  const out = await x.finish(s)
  assert.match(out, /Boathouse committed [0-9a-f]+ "Add the thing" on cx-ship/)
  assert.match(out, /Boathouse pushed cx-ship to origin/)
  assert.match(out, /Boathouse opened pull request #9\. PR: https:\/\/github\.com\/o\/r\/pull\/9 · open/)
  assert.match(x.remote(), /cx-ship/); assert.doesNotMatch(x.fix.g(x.fix.bare, 'log', '-1', '--format=%s', 'main'), /Add the thing/, 'main is untouched')
  assert.equal(x.fix.g(x.fix.bare, 'log', '-1', '--format=%s', 'cx-ship').trim(), 'Add the thing')
  const create = x.gh.calls().filter((c) => c.startsWith('pr create'))
  assert.equal(create.length, 1); assert.match(create[0]!, /^pr create --base main --head cx-ship --title Add the thing --body Opened by Boathouse/)
  assert.equal(x.gh.calls().filter((c) => /merge/.test(c)).length, 0, 'a Bot never merges')
  const r = x.get(s.id).result!
  assert.equal(r.commitsAhead, 1); assert.equal(r.pushed, true); assert.equal(r.dirty, false); assert.equal(r.pr?.number, 9)
  // finishing again: nothing to commit or push, the open PR is reported
  assert.match(await x.finish(s), /already has an open pull request: https:\/\/github\.com\/o\/r\/pull\/9/)
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 1)
})

h('an unauthorised push raises a card (prepare), and without the approved card nothing is committed or pushed', async (x) => {
  const s = x.task('cx-card', { ship: { mode: 'pr', base: 'origin/main' } })
  const p = await x.prepare(s)
  assert.equal(p._push, true); assert.equal(p._sensitive, 'send')
  const d = ctxTool(x).destructive!(p); assert.equal(d, true)
  assert.match(ctxTool(x).summary!(p, undefined as never), /Boathouse commits all its changes .* pushes its task branch/)
  const refused = await x.finish(s) // run without the card's proof
  assert.match(refused, /Not finished: pushing needs the owner's approval/)
  assert.doesNotMatch(x.remote(), /cx-card/)
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1, 'nothing committed either')
  const out = await x.finish(s, { approval: true })
  assert.match(out, /pushed cx-card/); assert.match(x.remote(), /cx-card/)
  // the model cannot supply the flag to dodge or force a card
  const forged = await ctxTool(x).prepare!({ action: 'finish', session: s.id, _push: false, _sensitive: 'x' }, ({ ctx: x.ctx, t: { agent: x.ctx.agents.ensureMain() } }) as never) as Record<string, unknown>
  assert.equal(forged._push, true)
})
const ctxTool = (x: X) => x.ctx.plugins.get('claude-code')!.tools.find((t) => t.name === 'code')!

h('a secret-looking file stops the finish: nothing staged, committed or pushed, the reason names the file', async (x) => {
  const s = x.task('cx-secret', { file: '.env', content: 'API_KEY=abc\n' })
  fs.writeFileSync(path.join(s.cwd, 'ok.txt'), 'fine\n')
  const out = await x.finish(s)
  assert.match(out, /Not finished: 1 file looks like secrets .*: \.env\./)
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1, 'no commit')
  assert.equal(x.fix.g(s.cwd, 'diff', '--cached', '--name-only').trim(), '', 'nothing staged')
  assert.doesNotMatch(x.remote(), /cx-secret/)
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 0)
})

h('a refused push is reported with what was done (the commit stands), and no PR is opened', async (x) => {
  const s = x.task('cx-refuse')
  const hook = path.join(x.fix.bare, 'hooks', 'pre-receive')
  fs.writeFileSync(hook, '#!/bin/sh\necho no >&2\nexit 1\n', { mode: 0o755 })
  const out = await x.finish(s)
  assert.match(out, /Boathouse committed .* Not finished: The push did not go through/)
  assert.equal(x.get(s.id).result?.commitsAhead, 1)
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 0)
})

h('a task recorded as branch-only commits and stops: nothing pushed, the reason plain', async (x) => {
  const s = x.task('cx-noforge', { ship: { mode: 'branch', why: 'The gh CLI is not signed in', base: 'origin/main' } })
  const out = await x.finish(s, { approval: true })
  assert.match(out, /Nothing was pushed: The gh CLI is not signed in/)
  assert.equal(x.get(s.id).result?.commitsAhead, 1)
})

h('a failing forge create is reported and the push stands', async (x) => {
  const s = x.task('cx-forgefail')
  fs.writeFileSync(path.join(x.gh.dir, 'createfail'), '')
  const out = await x.finish(s)
  assert.match(out, /pushed cx-forgefail to origin\..* Not finished: The pull request was not opened: GraphQL: boom/)
  assert.match(x.remote(), /cx-forgefail/)
})

h('a scratch session never pushes: it commits at most, and says why', async (x) => {
  const s = x.task('cx-scratch', { scratch: true, ship: { mode: 'branch', why: SCRATCH_WHY } })
  const out = await x.finish(s, { approval: true })
  assert.match(out, new RegExp(`${SCRATCH_WHY}: nothing was pushed`))
  assert.doesNotMatch(x.remote(), /cx-scratch/)
  assert.equal(x.gh.calls().filter((c) => c.startsWith('pr create')).length, 0)
})

h('a session still working is not finished', async (x) => {
  const s = x.task('cx-live')
  const r = x.get(s.id); r.state = 'running'; r.live = true; save(x.ctx, r, true)
  assert.match(await x.finish(s), /Not finished: .* is still working/)
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1)
})

h('a Claude-class engine is unchanged: no Boathouse git, no card flag, the ship contract goes to the worker', async (x) => {
  const s = x.task('cx-claude', { engine: 'opencode', ship: { mode: 'pr', base: 'origin/main' } })
  assert.equal((await x.prepare(s))._push, undefined, 'the worker pushes itself under its own rules')
  const c = x.get(s.id); c.state = 'stopped'; save(x.ctx, c, true) // not live: finish tries to resume it, which this stub engine cannot do
  await x.finish(s).catch(() => {})
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1, 'Boathouse committed nothing')
  assert.doesNotMatch(x.remote(), /cx-claude/)
})
