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

const stub = { id: 'codex', hint: '', enforcesAsk: true, admit: () => {}, query: (() => { throw new Error('not run') }) as never, isProcess: () => false } as const
registerEngine({ ...stub, shipsItself: false })

interface X { setRev(f: (r: unknown) => unknown): void; ctx: Ctx; fix: ReturnType<typeof fixture>; gh: ReturnType<typeof fakeGh>; task(n: string, o?: Partial<Rec> & { file?: string; content?: string }): Rec; get(id: string): Rec; remote(): string; prepare(s: Rec): Promise<Record<string, unknown>>; finish(s: Rec, o?: { approval?: boolean }): Promise<string> }
function h(name: string, fn: (x: X) => Promise<void>, o: { gitHooks?: boolean } = {}): void {
  test(name, async () => {
    let rev: (r: unknown) => unknown = () => ({ subject: 'Add the thing', body: '' })
    const { ctx, cleanup } = makeCtx(new FakeClaude([], ((r: unknown) => rev(r)) as never))
    const fix = fixture(), gh = fakeGh()
    const restoreGh = gh.install('gh')
    const level = mem.level
    mem.level = () => 50
    setup(ctx, fix.repo, { repos: [{ id: 'r1', label: 'Repo', path: fix.repo, base: 'origin/main', forge: 'github', ...(o.gitHooks ? { gitHooks: true } : {}) }] as never })
    const agent = ctx.agents.ensureMain()
    const tool = ctx.plugins.get('claude-code')!.tools.find((t) => t.name === 'code')!
    const tc = (approval?: boolean) => ({ ctx, source: 'user', signal: new AbortController().signal, authorizedBy: approval ? 'approval' : 'standing', widget: () => '', t: { agent: ctx.agents.get(agent.id)!, tAgentId: agent.id, tSessionId: ctx.agents.get(agent.id)!.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } }) as never
    const x: X = {
      ctx, fix, gh, setRev: (f) => { rev = f },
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
  assert.match(out, /Tabs committed [0-9a-f]+ "Add the thing" on cx-ship/)
  assert.match(out, /Tabs pushed cx-ship to origin/)
  assert.match(out, /Tabs opened pull request #9\. PR: https:\/\/github\.com\/o\/r\/pull\/9 · open/)
  assert.match(x.remote(), /cx-ship/); assert.doesNotMatch(x.fix.g(x.fix.bare, 'log', '-1', '--format=%s', 'main'), /Add the thing/, 'main is untouched')
  assert.equal(x.fix.g(x.fix.bare, 'log', '-1', '--format=%s', 'cx-ship').trim(), 'Add the thing')
  const create = x.gh.calls().filter((c) => c.startsWith('pr create'))
  assert.equal(create.length, 1); assert.match(create[0]!, /^pr create --base main --head cx-ship --title Add the thing --body Opened by Tabs/)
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
  assert.equal(p._push, true); assert.equal(p._sensitive, undefined) // a push is not a Skip floor: Skip waives its card
  const d = ctxTool(x).destructive!(p); assert.equal(d, true)
  assert.match(ctxTool(x).summary!(p, undefined as never), /Tabs commits all its changes .* pushes its task branch/)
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
  assert.match(out, /Tabs committed .* Not finished: The push did not go through/)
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

h('a Claude-class engine is unchanged: no Tabs git, no card flag, the ship contract goes to the worker', async (x) => {
  registerEngine(stub) // an engine that ships itself, like Claude Code
  try {
  const s = x.task('cx-claude', { engine: 'codex', ship: { mode: 'pr', base: 'origin/main' } })
  assert.equal((await x.prepare(s))._push, undefined, 'the worker pushes itself under its own rules')
  const c = x.get(s.id); c.state = 'stopped'; save(x.ctx, c, true) // not live: finish tries to resume it, which this stub engine cannot do
  await x.finish(s).catch(() => {})
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1, 'Tabs committed nothing')
  assert.doesNotMatch(x.remote(), /cx-claude/)
  } finally { registerEngine({ ...stub, shipsItself: false }) }
})

const tree = (x: X, b: string): string => { try { return x.fix.g(x.fix.bare, 'ls-tree', '-r', '--name-only', b) } catch { return '' } }
const creates = (x: X): string[] => x.gh.calls().filter((c) => c.startsWith('pr create'))
const stoppedClean = (x: X, s: Rec, b: string): void => { assert.doesNotMatch(x.remote(), new RegExp(b)); assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 1, 'no commit'); assert.equal(creates(x).length, 0) }

h('H1: with repo hooks on, a Bot finish still runs no hook (a worker-written .husky/pre-commit never executes)', async (x) => {
  x.fix.g(x.fix.repo, 'config', 'core.hooksPath', '.husky')
  const marker = path.join(x.fix.dir, 'ESCAPED')
  const s = x.task('cx-hook', { file: '.husky/pre-commit', content: `#!/bin/sh\necho ran > ${marker}\n` })
  fs.chmodSync(path.join(s.cwd, '.husky/pre-commit'), 0o755)
  const out = await x.finish(s)
  assert.equal(fs.existsSync(marker), false, 'the hook did not run')
  assert.match(out, /pushed cx-hook/)
}, { gitHooks: true })

h('H2: a tainted session needs the push card even when the start authorised it, and without it nothing is done', async (x) => {
  const s = x.task('cx-taint', { tainted: true, taintSources: ['web'] })
  assert.equal((await x.prepare(s))._push, true)
  assert.match(await x.finish(s), /Not finished: pushing needs the owner's approval/)
  stoppedClean(x, s, 'cx-taint')
  assert.match(await x.finish(s, { approval: true }), /pushed cx-taint/)
})

h('M3: token-shaped text in an innocently named file stops the finish', async (x) => {
  const s = x.task('cx-content', { file: 'docs/notes.md', content: 'aws_access_key_id = AKIAIOSFODNN7EXAMPLE\nghp_0123456789abcdefghijABCDEFGHIJ012345\n' })
  assert.match(await x.finish(s), /Not finished: 1 file contains text that looks like a key, token or password: docs\/notes\.md/)
  stoppedClean(x, s, 'cx-content')
})

h('M3: case tricks, a fullwidth .env and other common secret names all stop the finish', async (x) => {
  for (const [n, f] of [['c1', '.ENV'], ['c2', 'cfg/.Env.Local'], ['c3', 'keys/ID_RSA'], ['c4', 'sa/service-account.json'], ['c5', 'config/secrets.yml'], ['c6', '.\uff45nv'], ['c7', 'deploy/prod.pem.bak']] as const) {
    const s = x.task(`cx-${n}`, { file: f, content: 'k\n' })
    assert.match(await x.finish(s), /looks? like secrets/, f)
    stoppedClean(x, s, `cx-${n}`)
  }
})

h('L3: a nested git repository is not committed', async (x) => {
  const s = x.task('cx-nested', { file: 'sub/a.txt', content: 'a\n' })
  x.fix.g(path.join(s.cwd, 'sub'), 'init', '-q')
  fs.writeFileSync(path.join(s.cwd, 'sub', '.env'), 'SECRET=1\n')
  x.fix.g(path.join(s.cwd, 'sub'), 'add', 'a.txt'); x.fix.g(path.join(s.cwd, 'sub'), 'commit', '-q', '-m', 'n')
  assert.match(await x.finish(s), /nested git repository/)
  stoppedClean(x, s, 'cx-nested')
})

h('a symlink out of the worktree is committed as the link only, never the target file', async (x) => {
  const s = x.task('cx-link')
  fs.writeFileSync(path.join(x.fix.dir, 'outside-secret.txt'), 'TOPSECRET\n')
  fs.symlinkSync(path.join(x.fix.dir, 'outside-secret.txt'), path.join(s.cwd, 'link.txt'))
  await x.finish(s)
  assert.doesNotMatch(x.fix.g(x.fix.bare, 'show', 'cx-link:link.txt'), /TOPSECRET/)
})

h('L1/L2: the PR title and body are cleaned (no leading dash, token shapes scrubbed); an empty title falls back to the branch', async (x) => {
  x.setRev(() => ({ subject: '--repo=evil/x\nmore', body: '' }))
  const s = x.task('cx-argv', { lastText: `--web\n@/etc/passwd\nkey sk-ant-api03-${'A'.repeat(90)} and ghp_0123456789abcdefghijABCDEFGHIJ012345` })
  await x.finish(s)
  const c = creates(x)[0]!
  assert.match(c, /--title repo=evil\/x more --body /); assert.doesNotMatch(c, /sk-ant-api03-AAAA|ghp_0123/)
  x.setRev(() => ({ subject: '---', body: '' }))
  const t = x.task('cx-dash', { title: '@@--' })
  await x.finish(t)
  assert.match(creates(x)[1]!, /--title cx-dash /)
})

h('two finishes at once: one commits, the other is refused by the folder lock', async (x) => {
  const s = x.task('cx-race')
  const r = await Promise.all([x.finish(s), x.finish(s)])
  assert.equal(r.filter((o) => /Another git action is running/.test(o)).length, 1)
  assert.equal(x.fix.g(s.cwd, 'log', '--oneline').trim().split('\n').length, 2, 'exactly one commit')
})

h('owner active: prepare raises both classes and the summary says both; run refuses without the card', async (x) => {
  const s = x.task('cx-owner', { ownerInputAt: Date.now(), ship: { mode: 'pr', base: 'origin/main' } })
  const p = await x.prepare(s)
  assert.equal(p._ownerActive, true); assert.equal(p._push, true)
  const sum = ctxTool(x).summary!(p, undefined as never)
  assert.match(sum, /pushes its task branch/); assert.match(sum, /owner is also typing/)
  assert.match(await x.finish(s), /Not finished/)
  stoppedClean(x, s, 'cx-owner')
})

h('M1: a turn that starts while the message is being written stops the finish before the commit', async (x) => {
  const s = x.task('cx-mid')
  x.setRev(() => { const r = x.get(s.id); r.state = 'running'; r.live = true; save(x.ctx, r, true); return { subject: 'Mid', body: '' } })
  assert.match(await x.finish(s), /started working again/)
  stoppedClean(x, s, 'cx-mid')
})

h('L4: a file over the size cap stops the finish and is named', async (x) => {
  const s = x.task('cx-big')
  fs.writeFileSync(path.join(s.cwd, 'big.bin'), Buffer.alloc(6 * 1024 * 1024, 1))
  assert.match(await x.finish(s), /big\.bin is over 5 MB/)
  stoppedClean(x, s, 'cx-big')
})

h('M2: a session that is not in its own task worktree is never auto-committed (the folder may hold the owner\'s work)', async (x) => {
  x.fix.g(x.fix.repo, 'checkout', '-q', '-b', 'feat/own')
  fs.writeFileSync(path.join(x.fix.repo, 'owner-wip.txt'), 'mine\n')
  const rec = newRec(x.ctx.agents.ensureMain().id, x.fix.repo, { id: 's-own', state: 'idle', branch: 'feat/own', title: 'Own', engine: 'codex', ship: { mode: 'branch', why: 'Not its own worktree', base: 'origin/main' } })
  save(x.ctx, rec, true)
  assert.match(await x.finish(rec), /not a task worktree Tabs made.*Commit from the Git tab/)
  assert.equal(x.fix.g(x.fix.repo, 'log', '--oneline').trim().split('\n').length, 1)
})

h('follow-up: a secret already committed on the branch stops the push (the committed diff is scanned), nothing is pushed', async (x) => {
  const s = x.task('cx-old', { file: 'docs/n.md', content: 'AKIAIOSFODNN7EXAMPLE\n' })
  x.fix.g(s.cwd, 'add', '.'); x.fix.g(s.cwd, 'commit', '-q', '-m', 'worker commit') // committed before the finish: the tree is clean now
  const out = await x.finish(s)
  assert.match(out, /Not finished: 1 file in the branch's commits looks like secrets or contain a key, token or password: docs\/n\.md\. Nothing was pushed/)
  assert.doesNotMatch(x.remote(), /cx-old/); assert.equal(creates(x).length, 0)
})

h('follow-up: a secret-named file in an earlier commit stops the push', async (x) => {
  const s = x.task('cx-oldname', { file: 'deploy/.env', content: 'A=1\n' })
  x.fix.g(s.cwd, 'add', '-f', '.'); x.fix.g(s.cwd, 'commit', '-q', '-m', 'oops')
  assert.match(await x.finish(s), /in the branch's commits/)
  assert.doesNotMatch(x.remote(), /cx-oldname/)
})

h('follow-up: UTF-16 files with a BOM are decoded before the scan (LE and BE)', async (x) => {
  const tok = 'aws_access_key_id = AKIAIOSFODNN7EXAMPLE\n'
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(tok, 'utf16le')])
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(tok, 'utf16le').swap16()])
  for (const [n, b] of [['u1', le], ['u2', be]] as const) {
    const s = x.task(`cx-${n}`, { file: 'ok.txt', content: 'fine\n' })
    fs.writeFileSync(path.join(s.cwd, 'notes.txt'), b)
    assert.match(await x.finish(s), /1 file contains text that looks like a key, token or password: notes\.txt/, n)
    stoppedClean(x, s, `cx-${n}`)
  }
})

test('follow-up: scheme://user:pass@ credentials are redacted for any scheme, in redactSecrets and scrubExtra', async () => {
  const { redactSecrets } = await import('../../redact.js')
  const { scrubExtra } = await import('./scrub.js')
  for (const u of ['postgres://admin:hunter2pass@db.internal/app', 'redis://u:p4ssw0rd@10.0.0.1:6379', 'amqp://guest:guestpw@mq/', 'https://u:tokenvalue@example.com/x']) {
    assert.doesNotMatch(redactSecrets(`url ${u}`), /hunter2pass|p4ssw0rd|guestpw|tokenvalue/, u)
    assert.doesNotMatch(scrubExtra(`url ${u}`), /hunter2pass|p4ssw0rd|guestpw|tokenvalue/, u)
  }
  assert.equal(redactSecrets('see https://example.com/path and mailto:a@b.c'), 'see https://example.com/path and mailto:a@b.c')
})

const TOK = 'ghp_0123456789abcdefghijABCDEFGHIJ012345'
const commitFile = (x: X, cwd: string, f: string, c: string | Buffer, m = 'earlier'): void => { fs.mkdirSync(path.dirname(path.join(cwd, f)), { recursive: true }); fs.writeFileSync(path.join(cwd, f), c); x.fix.g(cwd, 'add', '--', f); x.fix.g(cwd, 'commit', '-q', '-m', m) }

h('committed-diff scan fails closed: no config, attribute, name quoting or binary shape lets a committed token through', async (x) => {
  x.fix.g(x.fix.repo, 'config', 'diff.noprefix', 'true'); x.fix.g(x.fix.repo, 'config', 'color.diff', 'always'); x.fix.g(x.fix.repo, 'config', 'diff.mnemonicPrefix', 'true')
  const cases: [string, string, string | Buffer][] = [
    ['k1', 'plain.txt', `${TOK}\n`],
    ['k2', 'naïve/résumé.txt', `${TOK}\n`],
    ['k3', 'tab\tname.txt', `${TOK}\n`],
    ['k4', 'bin.dat', Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`${TOK}\n`)])],
    ['k5', 'plusplus.txt', `++ ${TOK}\n`], // the added line reads `+++ ...` in the patch
  ]
  for (const [n, f, c] of cases) {
    const s = x.task(`cx-${n}`, { file: 'ok.txt', content: 'x\n' })
    commitFile(x, s.cwd, f, c)
    assert.match(await x.finish(s), /in the branch's commits/, f)
    assert.doesNotMatch(x.remote(), new RegExp(`cx-${n}`), f); assert.equal(creates(x).length, 0)
  }
  const a = x.task('cx-attr', { file: 'ok.txt', content: 'x\n' })
  commitFile(x, a.cwd, '.gitattributes', '*.log -diff\n'); commitFile(x, a.cwd, 'app.log', `${TOK}\n`)
  assert.match(await x.finish(a), /in the branch's commits/); assert.doesNotMatch(x.remote(), /cx-attr/)
})

h('committed-diff scan: a clean earlier commit still pushes; no recorded or an odd base stops with a reason', async (x) => {
  const ok = x.task('cx-clean', { file: 'ok.txt', content: 'x\n' }); commitFile(x, ok.cwd, 'fine.txt', 'fine\n')
  assert.match(await x.finish(ok), /pushed cx-clean/)
  for (const [n, ship] of [['nb', { mode: 'pr', authorised: true }], ['bad', { mode: 'pr', authorised: true, base: '--output=/tmp/x' }], ['bad2', { mode: 'pr', authorised: true, base: 'origin/a b' }]] as const) {
    const s = x.task(`cx-${n}`, { ship: ship as never })
    const out = await x.finish(s)
    if (n === 'nb') assert.match(out, /base is not recorded.*Nothing was pushed/)
    else assert.match(out, /Nothing was pushed|Nothing to commit or push|plain commit or origin branch/, n) // git itself finds no sane range for these
    assert.doesNotMatch(x.remote(), new RegExp(`cx-${n}`))
  }
})

h('an odd-length big-endian UTF-16 file does not break the scan', async (x) => {
  const s = x.task('cx-odd', { file: 'u.txt', content: Buffer.from([0xfe, 0xff, 0x00, 0x41, 0x42]) as never })
  assert.match(await x.finish(s), /pushed cx-odd/)
})
