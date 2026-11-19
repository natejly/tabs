// Scratch sessions (T3 parity row 12): a fresh git folder with no project and no remote, owner-only routes, the policy treating the folder as the worktree, no push or PR, Turn into project, cleanup and the cap.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { SCRATCH_REPO, SCRATCH_WHY } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { storeKey } from '../../providers/keys.js'
import { HttpError } from '../../util.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { registerEngine } from './engines.js'
import { done, Gate, init, installFake, newRec, say } from './fakesdk.js'
import { wantsScratch } from './intent.js'
import { mem } from './memory.js'
import { classify, policyInput, touchesOwnerData } from './policy.js'
import { save, stop } from './runner.js'
import { dirBytes, isScratchDir, removeScratchDir, scratchEnv, scratchRoot } from './scratch.js'
import { checkDest } from './scratchops.js'
import { shipAllowed } from './ship.js'
import { config, DEFAULT_CONFIG, saveConfig, sessions, type Rec } from './store.js'
import { codeTools } from './tools.js'

const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined),
}
let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
const tmp = (p: string): string => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p)))

interface X {
  ctx: Ctx; agentId: string; home: string; realHome: string | undefined; fakes: ReturnType<typeof installFake>['fakes']
  http(p: string, method?: string, body?: unknown, token?: string): Promise<{ status: number; j: any }> // eslint-disable-line @typescript-eslint/no-explicit-any
  start(over?: Record<string, unknown>): Promise<string>
  rec(id: string): Rec
  call(input: Record<string, unknown>): Promise<string>
}
function t(name: string, scripts: () => Parameters<typeof installFake>[0], fn: (x: X) => Promise<void>): void {
  test(name, opts, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const home = tmp('cc-scr-home-')
    const oldHome = process.env.HOME
    process.env.HOME = home // the secret-folder rules read os.homedir() each time
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [] })
    storeKey(ctx, 'anthropic', 'sk-ant-test-1234')
    const fake = installFake(scripts())
    const orig = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    const app = createApp(ctx, 'tok')
    const cap = scratchEnv.capBytes
    const x: X = {
      ctx, agentId, home, realHome: oldHome, fakes: fake.fakes,
      http: async (p, method = 'GET', body, token = 'tok') => {
        const r = await app.request(`/api/claude-code${p}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
        return { status: r.status, j: await r.json().catch(() => ({})) }
      },
      start: async (over = {}) => { const r = await x.http('/scratch', 'POST', { prompt: 'try a sort function', ...over }); assert.equal(r.status, 200, JSON.stringify(r.j)); return r.j.id as string },
      rec: (id) => sessions(ctx).get(id)!,
      call: (input) => ctx.plugins.get('claude-code')!.tools.find((y) => y.name === 'code')!.run(input, { ctx, source: 'user', signal: new AbortController().signal, widget: () => 'e1', t: { agent: ctx.agents.get(agentId)!, tAgentId: agentId, tSessionId: ctx.agents.get(agentId)!.currentSessionId, mSessionId: 's' }, turn: { quiet: false, tainted: false, sources: new Set<string>(), source: 'user' as const } } as never),
    }
    try { await fn(x) } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = orig; scratchEnv.capBytes = cap
      if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome
      cleanup(); fs.rmSync(home, { recursive: true, force: true })
    }
  })
}
const hold = () => [[init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]]
/** A stopped, idle scratch session (a start whose worker has ended), so it can be moved or deleted. */
const settle = async (x: X, id: string): Promise<Rec> => { await stop(x.ctx, id); const s = x.rec(id); s.state = 'idle'; s.live = false; save(x.ctx, s, true); for (let n = 0; n < 50 && fs.existsSync(path.join(s.cwd, '.git', 'index.lock')); n++) await new Promise((r) => setTimeout(r, 100)); return x.rec(id) }

t('create: a fresh git folder under <dataRoot>/code-scratch/<id>, scratch branch, one commit, no remote, the session is marked scratch', hold, async (x) => {
  const id = await x.start()
  const s = x.rec(id)
  assert.equal(s.scratch, true)
  assert.equal(s.repoId, SCRATCH_REPO)
  assert.equal(s.cwd, path.join(fs.realpathSync(scratchRoot(x.ctx)), id))
  assert.equal(s.branch, 'scratch')
  assert.equal(s.madeWt, s.cwd)
  assert.equal(s.origin, 'user')
  assert.equal(s.ship?.mode, 'branch')
  assert.equal(s.ship?.why, SCRATCH_WHY)
  assert.equal(g(s.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), 'scratch')
  assert.equal(g(s.cwd, 'rev-list', '--count', 'HEAD'), '1')
  assert.equal(g(s.cwd, 'remote'), '')
  assert.equal(s.ship?.baseSha, g(s.cwd, 'rev-parse', 'HEAD'))
  assert.equal(x.fakes[0]!.options.cwd, s.cwd) // the engine runs in the scratch folder
  assert.equal(config(x.ctx).repos.length, 0) // not an approved repo, and none was added
  assert.ok(isScratchDir(x.ctx, s.cwd))
  assert.equal((await x.http('/scratch')).j.folders.length, 1)
})

t('create: engines other than Claude Code go through the same path; an engine that is not available is a plain 409 and leaves no folder', hold, async (x) => {
  registerEngine({ id: 'opencode', hint: '', enforcesAsk: true, admit: () => { throw new HttpError(409, 'OpenCode is not installed.') }, query: (() => { throw new Error('unused') }) as never, isProcess: () => false })
  const r = await x.http('/scratch', 'POST', { prompt: 'x', engine: 'opencode' })
  assert.equal(r.status, 409)
  assert.match(r.j.error, /OpenCode is not installed/)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.ok(!fs.existsSync(scratchRoot(x.ctx)) || fs.readdirSync(scratchRoot(x.ctx)).length === 0)
  assert.equal((await x.http('/scratch', 'POST', { prompt: '   ' })).status, 400)
  assert.equal((await x.http('/scratch', 'POST', { prompt: 'x', engine: 'nonsense' })).status, 400)
})

t('policy: the scratch folder is the worktree: edits inside allow, outside ask, a sibling scratch folder and the data root count as secret folders', hold, async (x) => {
  if (x.realHome) process.env.HOME = x.realHome // the other-user's-home rule compares against the real home folder; the temp one only exists for the secret-folder tests
  const a = x.rec(await x.start()), b = x.rec(await x.start())
  const pin = (tool: string, input: Record<string, unknown>, rec: Rec = a) => classify(policyInput(x.ctx, rec, tool, input))
  assert.deepEqual([pin('Write', { file_path: path.join(a.cwd, 'sort.js'), content: 'x' }).r, pin('Write', { file_path: path.join(a.cwd, 'sort.js'), content: 'x' }).why], ['allow', 'inside the worktree'])
  assert.equal(pin('Bash', { command: 'ls' }).r, 'allow')
  assert.equal(pin('Write', { file_path: path.join(os.tmpdir(), 'elsewhere.txt'), content: 'x' }).r, 'ask') // no writes outside it
  assert.equal(pin('Write', { file_path: path.join(a.cwd, '.env'), content: 'x' }).r, 'ask') // the usual secret rules
  assert.equal(pin('Write', { file_path: path.join(a.cwd, '..', 'x.txt'), content: 'x' }).r, 'ask')
  const sib = pin('Read', { file_path: path.join(b.cwd, 'notes.txt') })
  assert.equal(sib.r, 'ask') // another scratch folder lives in the data root: owner data
  assert.match(sib.why, /secrets|credentials/)
  assert.equal(pin('Bash', { command: `cat ${path.join(x.ctx.cfg.dataRoot, 'server.json')}` }).r, 'ask')
  // Skip's vault floor: naming its own folder is fine, naming the data root is not
  assert.equal(touchesOwnerData(x.ctx, { command: `cd ${a.cwd} && ls` }, undefined, a.cwd), false)
  assert.equal(touchesOwnerData(x.ctx, { command: `cat ${b.cwd}/x` }, undefined, a.cwd), true)
  assert.equal(touchesOwnerData(x.ctx, { command: `cat ${x.ctx.cfg.dataRoot}/server.json` }, undefined, a.cwd), true)
})

t('git: push and pull request are refused (even with a remote added by the worker); commit works; the view says scratch', hold, async (x) => {
  const id = await x.start()
  const s = x.rec(id)
  fs.writeFileSync(path.join(s.cwd, 'sort.js'), 'x\n')
  const bare = tmp('cc-scr-bare-'); g(bare, 'init', '-q', '--bare')
  g(s.cwd, 'remote', 'add', 'origin', bare) // a worker (or the owner in a terminal) wired a remote up
  const v = (await x.http(`/sessions/${id}/git`)).j
  assert.equal(v.scratch, true)
  assert.equal(v.can.push, `${SCRATCH_WHY}.`)
  assert.equal(v.can.pr, `${SCRATCH_WHY}.`)
  assert.equal(v.can.commit, undefined)
  assert.equal(v.next, 'commit')
  for (const [p, b] of [['push', {}], ['pr', { title: 'x' }]] as const) {
    const r = await x.http(`/sessions/${id}/git/${p}`, 'POST', b)
    assert.equal(r.status, 409, p)
    assert.match(r.j.error, /scratch folder/)
  }
  assert.equal(g(bare, 'branch', '--list'), '') // nothing reached the remote
  const c = await x.http(`/sessions/${id}/git/commit`, 'POST', { message: 'add sort', paths: ['sort.js'], seen: ['sort.js'], confirmWorking: true })
  assert.equal(c.status, 200, JSON.stringify(c.j))
  assert.equal(g(s.cwd, 'rev-list', '--count', 'HEAD'), '2')
  const after = (await x.http(`/sessions/${id}/git`)).j
  assert.equal(after.next, null)
  assert.equal(after.can.push, `${SCRATCH_WHY}.`)
  fs.rmSync(bare, { recursive: true, force: true })
})

t('checkpoints and the diff work in a scratch folder', hold, async (x) => {
  const id = await x.start()
  const s = x.rec(id)
  fs.writeFileSync(path.join(s.cwd, 'a.txt'), 'hello\n')
  const d = await x.http(`/sessions/${id}/diff`)
  assert.equal(d.status, 200, JSON.stringify(d.j))
  assert.ok(d.j.files.some((f: { path: string }) => f.path === 'a.txt'))
  assert.equal((await x.http(`/sessions/${id}/checkpoints`)).status, 200)
})

t('turn into project: moves the folder, approves it as a repo, re-points the session, keeps history and git working', hold, async (x) => {
  const id = await x.start()
  const s0 = await settle(x, id)
  fs.writeFileSync(path.join(s0.cwd, 'sort.js'), 'x\n'); g(s0.cwd, 'add', '.'); g(s0.cwd, 'commit', '-q', '-m', 'add sort')
  s0.sdkSessionId = 'sdk-old'; save(x.ctx, s0, true)
  const old = s0.cwd
  const dest = path.join(tmp('cc-scr-dest-'), 'my-sorter')
  const r = await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest, label: 'Sorter' })
  assert.equal(r.status, 200, JSON.stringify(r.j))
  assert.equal(r.j.label, 'Sorter')
  assert.ok(!fs.existsSync(old)) // moved, not copied
  assert.equal(g(dest, 'log', '-1', '--format=%s'), 'add sort')
  const repo = config(x.ctx).repos.find((y) => y.id === r.j.repoId)!
  assert.equal(repo.path, fs.realpathSync(dest))
  assert.equal(repo.label, 'Sorter')
  const s = x.rec(id)
  assert.equal(s.repoId, repo.id)
  assert.equal(s.cwd, fs.realpathSync(dest))
  assert.equal(s.scratch, undefined)
  assert.equal(s.sdkSessionId, undefined) // the old conversation is keyed by the old folder
  assert.equal(s.ship?.why, 'This project has no remote yet')
  const v = (await x.http(`/sessions/${id}/git`)).j
  assert.equal(v.scratch, undefined)
  assert.match(v.can.push, /no origin remote|no remote/i) // an ordinary project now: the normal reasons
  assert.equal(v.can.commit, 'Nothing to commit.') // not "protected branch": the session carries on as a task branch off main
  assert.equal(repo.base, 'main')
  assert.equal(g(dest, 'rev-parse', 'main'), g(dest, 'rev-parse', 'scratch'))
  assert.equal(g(dest, 'rev-parse', '--abbrev-ref', 'HEAD'), 'scratch')
  assert.equal(s.branch, 'scratch')
  assert.equal((await x.http('/scratch')).j.folders.length, 0)
  assert.equal((await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: tmp('cc-x-') })).status, 409) // no longer scratch
  fs.rmSync(path.dirname(dest), { recursive: true, force: true })
})

t('turn into project: an existing empty folder works; a phone, a running session and a non-scratch session are refused', hold, async (x) => {
  const id = await x.start()
  const dest = tmp('cc-scr-empty-')
  assert.equal((await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest }, 'dev-tok')).status, 403)
  assert.equal((await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest })).status, 409) // still running
  assert.ok(fs.existsSync(x.rec(id).cwd))
  await settle(x, id)
  assert.equal((await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest })).status, 200)
  assert.equal(g(dest, 'rev-parse', '--abbrev-ref', 'HEAD'), 'scratch')
  assert.equal((await x.http('/sessions/nope/scratch/project', 'POST', { path: dest })).status, 404)
  const plain = newRec(x.agentId, dest, { id: 'plain', state: 'idle' }); save(x.ctx, plain, true)
  assert.equal((await x.http('/sessions/plain/scratch/project', 'POST', { path: tmp('cc-y-') })).status, 409)
  fs.rmSync(dest, { recursive: true, force: true })
})

t('turn into project refuses: non-empty folder, secret dirs, the data root, the scratch folder, home, root, a link, a relative path', hold, async (x) => {
  const id = await x.start()
  const s = await settle(x, id)
  const post = async (p: unknown) => x.http(`/sessions/${id}/scratch/project`, 'POST', { path: p })
  const full = tmp('cc-scr-full-'); fs.writeFileSync(path.join(full, 'a.txt'), 'x')
  assert.deepEqual([(await post(full)).status, (await post(full)).j.error], [409, 'That folder is not empty. Pick an empty folder, or make a new one.'])
  fs.mkdirSync(path.join(x.home, '.ssh')); fs.mkdirSync(path.join(x.home, '.boathouse'))
  assert.match((await post(path.join(x.home, '.ssh', 'proj'))).j.error, /secrets or credentials \(\.ssh\)/)
  assert.match((await post(path.join(x.home, '.SSH', 'proj'))).j.error, /secrets or credentials|above that one does not exist/) // any spelling of the case
  assert.equal((await post(path.join(x.home, '.boathouse', 'proj'))).status, 400)
  fs.mkdirSync(path.join(x.home, '.config', 'gh'), { recursive: true })
  assert.equal((await post(path.join(x.home, '.config', 'gh', 'proj'))).status, 400)
  assert.match((await post(path.join(x.ctx.cfg.dataRoot, 'proj'))).j.error, /data folder|secrets/)
  assert.match((await post(path.join(scratchRoot(x.ctx), 'proj'))).j.error, /data folder|secrets/)
  assert.match((await post(path.join(s.cwd, 'inner'))).j.error, /data folder|scratch folder itself|secrets/)
  assert.equal((await post(x.home)).status, 400)
  assert.equal((await post('/')).status, 400)
  assert.equal((await post('relative/dir')).status, 400)
  assert.equal((await post(path.join(tmp('cc-scr-gone-'), 'a', 'b'))).status, 400) // the folder above does not exist
  const target = tmp('cc-scr-link-'); const link = path.join(tmp('cc-scr-links-'), 'l'); fs.symlinkSync(target, link)
  assert.match((await post(link)).j.error, /link/)
  const inGit = tmp('cc-scr-gitd-'); fs.mkdirSync(path.join(inGit, '.git')); fs.rmSync(path.join(inGit, '.git'), { recursive: true })
  assert.equal(config(x.ctx).repos.length, 0) // nothing was approved
  assert.ok(fs.existsSync(s.cwd) && x.rec(id).scratch === true) // and nothing moved
  assert.throws(() => checkDest(x.ctx, path.join(x.home, '.ssh', 'k'), s.cwd), /secrets/)
  for (const d of [full, target, path.dirname(link)]) fs.rmSync(d, { recursive: true, force: true })
})

t('turn into project: a hostile .git (fsmonitor, hooks, alternates in it) is reset before anything runs; a .git that is a link or file is refused and nothing moves', hold, async (x) => {
  const id = await x.start()
  const s = await settle(x, id)
  const mark = path.join(x.home, 'ran.txt')
  fs.appendFileSync(path.join(s.cwd, '.git', 'config'), `[core]\n\tfsmonitor = touch ${mark}\n\thooksPath = /tmp\n[remote "origin"]\n\turl = https://example.invalid/x.git\n[filter "x"]\n\tclean = touch ${mark}\n`)
  fs.writeFileSync(path.join(s.cwd, '.git', 'hooks', 'post-commit'), `#!/bin/sh\ntouch ${mark}\n`, { mode: 0o755 })
  fs.mkdirSync(path.join(s.cwd, '.git', 'objects', 'info'), { recursive: true }); fs.writeFileSync(path.join(s.cwd, '.git', 'objects', 'info', 'alternates'), '/somewhere/else/objects\n')
  const dest = path.join(tmp('cc-scr-hostile-'), 'p')
  const r = await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest })
  assert.equal(r.status, 200, JSON.stringify(r.j))
  const cfg = fs.readFileSync(path.join(dest, '.git', 'config'), 'utf8')
  assert.doesNotMatch(cfg, /fsmonitor|hooksPath|remote|filter|clean|example\.invalid/)
  assert.deepEqual(fs.readdirSync(path.join(dest, '.git', 'hooks')), [])
  assert.ok(!fs.existsSync(path.join(dest, '.git', 'objects', 'info', 'alternates')))
  assert.equal(g(dest, 'remote'), '')
  g(dest, 'status'); g(dest, 'log', '-1')
  assert.ok(!fs.existsSync(mark)) // nothing the worker planted ran
  fs.rmSync(path.dirname(dest), { recursive: true, force: true })
  // a .git that is a link out, or a file pointing at another repo, is refused before any move
  const id2 = await x.start()
  const s2 = await settle(x, id2)
  const other = tmp('cc-scr-victim-'); g(other, 'init', '-q')
  fs.rmSync(path.join(s2.cwd, '.git'), { recursive: true }); fs.writeFileSync(path.join(s2.cwd, '.git'), `gitdir: ${path.join(other, '.git')}\n`)
  const d2 = path.join(tmp('cc-scr-hostile2-'), 'p')
  const r2 = await x.http(`/sessions/${id2}/scratch/project`, 'POST', { path: d2 })
  assert.equal(r2.status, 409); assert.match(r2.j.error, /not a plain folder/)
  assert.ok(fs.existsSync(s2.cwd) && !fs.existsSync(d2) && x.rec(id2).scratch === true)
  assert.equal(config(x.ctx).repos.length, 1) // only the first project; the victim was never approved
  fs.rmSync(path.dirname(d2), { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true })
})

t('a scratch session gets no pre-authorised push: the start approval never covers it', hold, async (x) => {
  const s = x.rec(await x.start())
  assert.equal(shipAllowed({ cwd: s.cwd, branch: s.branch, madeWt: s.madeWt, ship: { ...s.ship!, authorised: true } }, 'Bash', { command: 'git push -u origin scratch' }), false)
})

t('cleanup: deleting needs a confirm and a stopped session; the plain session DELETE and a phone cannot remove a scratch folder', hold, async (x) => {
  const id = await x.start()
  const cwd = x.rec(id).cwd
  assert.equal((await x.http(`/sessions/${id}/scratch/delete`, 'POST', { confirm: true })).status, 409) // running
  await settle(x, id)
  assert.equal((await x.http(`/sessions/${id}/scratch/delete`, 'POST', { confirm: true }, 'dev-tok')).status, 403)
  const ask = await x.http(`/sessions/${id}/scratch/delete`, 'POST', {})
  assert.equal(ask.status, 409); assert.equal(ask.j.needsConfirm, true)
  assert.ok(fs.existsSync(cwd) && x.rec(id)) // nothing deleted without the confirm
  const plain = await x.http(`/sessions/${id}`, 'DELETE')
  assert.equal(plain.status, 409); assert.ok(fs.existsSync(cwd))
  assert.equal((await x.http(`/sessions/${id}/scratch/delete`, 'POST', { confirm: true })).status, 200)
  assert.ok(!fs.existsSync(cwd))
  assert.equal(sessions(x.ctx).get(id), undefined)
  assert.equal((await x.http(`/sessions/${id}/scratch/delete`, 'POST', { confirm: true })).status, 404)
})

t('cleanup: a project that was a scratch folder is not touched by scratch deletion; removal only ever touches direct children of the scratch root', hold, async (x) => {
  const id = await x.start()
  await settle(x, id)
  const dest = tmp('cc-scr-keep-')
  await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest })
  assert.equal((await x.http(`/sessions/${id}/scratch/delete`, 'POST', { confirm: true })).status, 409)
  assert.ok(fs.existsSync(path.join(dest, '.git')))
  // a record that points somewhere else can never aim removal at it
  const outside = tmp('cc-scr-out-'); fs.writeFileSync(path.join(outside, 'keep.txt'), 'k')
  assert.equal(removeScratchDir(x.ctx, outside), false)
  assert.equal(removeScratchDir(x.ctx, scratchRoot(x.ctx)), false)
  assert.equal(removeScratchDir(x.ctx, x.ctx.cfg.dataRoot), false)
  fs.mkdirSync(scratchRoot(x.ctx), { recursive: true })
  fs.symlinkSync(outside, path.join(scratchRoot(x.ctx), 'linky'))
  assert.equal(removeScratchDir(x.ctx, path.join(scratchRoot(x.ctx), 'linky')), false)
  assert.ok(fs.existsSync(path.join(outside, 'keep.txt')))
  for (const d of [dest, outside]) fs.rmSync(d, { recursive: true, force: true })
})

t('cap: a new scratch session is refused once scratch folders use the allowance; deleting one makes room', hold, async (x) => {
  const id = await x.start()
  fs.writeFileSync(path.join(x.rec(id).cwd, 'big.bin'), Buffer.alloc(4096))
  scratchEnv.capBytes = 2048
  assert.ok(dirBytes(x.rec(id).cwd) >= 4096)
  const r = await x.http('/scratch', 'POST', { prompt: 'again' })
  assert.equal(r.status, 409)
  assert.match(r.j.error, /Delete old scratch sessions/)
  assert.equal(sessions(x.ctx).list().length, 1)
  assert.equal(fs.readdirSync(scratchRoot(x.ctx)).length, 1) // the refused start left no folder
  const u = (await x.http('/scratch')).j
  assert.equal(u.capBytes, 2048); assert.ok(u.usedBytes >= 4096)
  await settle(x, id)
  await x.http(`/sessions/${id}/scratch/delete`, 'POST', { confirm: true })
  assert.equal((await x.http('/scratch', 'POST', { prompt: 'again' })).status, 200)
})

t('routes: a paired phone gets 403 on every scratch route', hold, async (x) => {
  const id = await x.start()
  for (const [p, m, b] of [['/scratch', 'GET'], ['/scratch', 'POST', { prompt: 'x' }], [`/sessions/${id}/scratch/project`, 'POST', { path: '/tmp/x' }], [`/sessions/${id}/scratch/delete`, 'POST', { confirm: true }]] as const) {
    assert.equal((await x.http(p, m, b, 'dev-tok')).status, 403, `${m} ${p}`)
    assert.equal((await x.http(p, m, b, '')).status, 401, `${m} ${p} without a token`)
  }
  assert.equal(sessions(x.ctx).list().length, 1)
})

t('intent: the owner\'s words for a scratch folder, and only those', () => [], async () => {
  const yes = [{ repo: 'scratch' }, { repo: 'a scratch folder' }, { repo: 'no project' }, { repo: 'Throwaway' }, { text: 'try this in a scratch folder: a sort function' }, { text: 'Start a scratch session and prototype a parser' }, { text: 'do it in a new scratch dir please' }, { text: 'prototype this with no project' }]
  const no = [{ repo: 'Repo' }, { repo: 'scratchpad-app' }, { repo: 'scratch', resume: '11111111-1111-1111-1111-111111111111' }, { repo: 'scratch', worktree: '/some/path' }, { text: 'clean up the scratch folder handling in the repo' }, { text: 'fix the scratch buffer bug' }, { text: 'add a project page' }, { repo: 'Repo', text: 'in a scratch folder' }, {}]
  for (const i of yes) assert.equal(wantsScratch(i), true, JSON.stringify(i))
  for (const i of no) assert.equal(wantsScratch(i), false, JSON.stringify(i))
})

t('Bot start: code start with no repo and scratch words makes a scratch session; the card says so; an approved repo called scratch wins; a Bot cannot turn it into a project', hold, async (x) => {
  const tool = codeTools.find((y) => y.name === 'code')!
  const prep = (i: Record<string, unknown>) => tool.prepare!(i, { ctx: x.ctx, t: { agent: x.ctx.agents.get(x.agentId)! }, turn: { tainted: false, sources: new Set() }, signal: new AbortController().signal } as never)
  const p = await prep({ action: 'start', prompt: 'try a sort function in a scratch folder' })
  assert.equal(p.scratch, true)
  const text = tool.summary!(p, { ctx: x.ctx } as never)
  assert.match(text, /scratch folder, no project/)
  assert.match(text, /pushes nothing/)
  assert.doesNotMatch(text, /pull request/)
  assert.equal((await prep({ action: 'start', repo: 'scratch', prompt: 'x', scratch: false })).scratch, true)
  const forged = await prep({ action: 'start', repo: 'Nope', prompt: 'x', scratch: true }).catch((e: Error) => e.message)
  assert.match(String(forged), /No repo called/) // a model-supplied flag means nothing
  const out = await x.call({ action: 'start', repo: 'scratch', prompt: 'try a sort function', title: 'Sorter' })
  const id = /session (\S+)/.exec(out)![1]!
  assert.match(out, /scratch folder with no project/)
  const s = x.rec(id)
  assert.equal(s.scratch, true); assert.equal(s.origin, 'agent'); assert.equal(s.agentId, x.agentId)
  assert.equal(s.ship?.why, SCRATCH_WHY)
  assert.equal((await x.http(`/sessions/${id}/git/push`, 'POST', {})).status, 409)
  // an approved repo that happens to be named scratch is a real repo
  const repo = tmp('cc-scr-named-'); g(repo, 'init', '-q', '-b', 'main'); g(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, repos: [{ id: 'r1', label: 'scratch', path: repo, base: 'main' }] })
  assert.equal((await prep({ action: 'start', repo: 'scratch', prompt: 'x', worktree: 'none' })).scratch, undefined)
  fs.rmSync(repo, { recursive: true, force: true })
})

t('a scratch session that ends in a refused start leaves no folder behind (memory too low)', () => [], async (x) => {
  mem.level = () => 15
  const r = await x.http('/scratch', 'POST', { prompt: 'x' })
  assert.equal(r.status, 409)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.ok(!fs.existsSync(scratchRoot(x.ctx)) || fs.readdirSync(scratchRoot(x.ctx)).length === 0)
})

void done; void say
