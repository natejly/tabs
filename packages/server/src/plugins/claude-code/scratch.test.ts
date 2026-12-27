// Scratch sessions (parity row 12): a fresh git folder with no project and no remote, owner-only routes, the policy treating the folder as the worktree, no push or PR, Turn into project, cleanup and the cap.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { SCRATCH_REPO, SCRATCH_WHY } from '@tabs/protocol'
import type { Ctx } from '../../ctx.js'
import { createApp } from '../../http.js'
import { HttpError } from '../../util.js'
import { FakeClaude, makeCtx } from '../../testutil.js'
import type { PluginManifest } from '../types.js'
import { registerEngine } from './engines.js'
import { done, Gate, init, installFake, newRec, say } from './fakesdk.js'
import { wantsScratch } from './intent.js'
import { mem } from './memory.js'
import { classify, policyInput, touchesOwnerData } from './policy.js'
import { beginTurn, endTurn } from './checkpoint.js'
import * as gitMod from './git.js'
import { save, stop } from './runner.js'
import { disk } from '../../uploads/blobs.js'
import { capOf, claimScratch, dirBytes, gitDirOf, isScratchDir, removeScratchDir, scratchEnv, scratchRoot, scratchRootProblem, sessionCapOf } from './scratch.js'
import { checkDest, checkDestWarn, enforceCap, moveEnv } from './scratchops.js'
import { shipAllowed } from './ship.js'
import { config, DEFAULT_CONFIG, events, saveConfig, sessions, type Rec } from './store.js'
import { codeTools } from './tools.js'

const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined),
}
let gitOk = true
try { execFileSync('git', ['--version']) } catch { gitOk = false }
const opts = { skip: gitOk ? false : 'git is not installed' }
const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
/** git for a test that races the session's own end-of-turn checkpoint on the same index: waits out its short index.lock. */
const gw = (cwd: string, ...a: string[]): string => {
  for (let n = 0; ; n++) {
    try { return g(cwd, ...a) } catch (e) { if (n >= 40 || !/index\.lock/.test(String(e))) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100) }
  }
}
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
    const sroot = path.join(tmp('cc-scr-root-'), 'scratch') // never the real ~/boathouse-scratch, whatever HOME a test sets
    saveConfig(ctx, { ...DEFAULT_CONFIG, repos: [], scratchRoot: sroot })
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
const settle = async (x: X, id: string): Promise<Rec> => { await stop(x.ctx, id); const s = x.rec(id); s.state = 'idle'; s.live = false; save(x.ctx, s, true); for (let n = 0; n < 50 && fs.existsSync(path.join(gitDirOf(x.ctx, id), 'index.lock')); n++) await new Promise((r) => setTimeout(r, 100)); return x.rec(id) }

t('create: a fresh git folder under the scratch root (outside the data root), its repository in a separate git dir, scratch branch, one commit, no remote, the session is marked scratch', hold, async (x) => {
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
  // the worktree's .git is only a gitfile; the repository (config, hooks, objects) is outside the folder, in the data root
  assert.ok(fs.lstatSync(path.join(s.cwd, '.git')).isFile())
  assert.equal(fs.realpathSync(g(s.cwd, 'rev-parse', '--absolute-git-dir')), fs.realpathSync(gitDirOf(x.ctx, id)))
  assert.ok(fs.realpathSync(gitDirOf(x.ctx, id)).startsWith(fs.realpathSync(x.ctx.cfg.dataRoot) + path.sep))
  assert.ok(!fs.realpathSync(s.cwd).startsWith(fs.realpathSync(x.ctx.cfg.dataRoot) + path.sep)) // the folders are not in the data root
  assert.ok(!fs.existsSync(path.join(gitDirOf(x.ctx, id), 'hooks')) || fs.readdirSync(path.join(gitDirOf(x.ctx, id), 'hooks')).length === 0) // no template hooks
})

t('create: engines other than Claude Code go through the same path; an engine that is not available is a plain 409 and leaves no folder', hold, async (x) => {
  registerEngine({ id: 'codex', hint: '', enforcesAsk: true, admit: () => { throw new HttpError(409, 'Codex is not installed.') }, query: (() => { throw new Error('unused') }) as never, isProcess: () => false })
  const r = await x.http('/scratch', 'POST', { prompt: 'x', engine: 'codex' })
  assert.equal(r.status, 409)
  assert.match(r.j.error, /Codex is not installed/)
  assert.equal(sessions(x.ctx).list().length, 0)
  assert.ok(!fs.existsSync(scratchRoot(x.ctx)) || fs.readdirSync(scratchRoot(x.ctx)).length === 0)
  assert.equal((await x.http('/scratch', 'POST', { prompt: '   ' })).status, 400)
  assert.equal((await x.http('/scratch', 'POST', { prompt: 'x', engine: 'nonsense' })).status, 400)
})

t('policy: the scratch folder is the worktree: edits inside allow, outside ask, writes into .git or .gitattributes ask, the data root is a secret folder', hold, async (x) => {
  if (x.realHome) process.env.HOME = x.realHome // the other-user's-home rule compares against the real home folder; the temp one only exists for the secret-folder tests
  const a = x.rec(await x.start()), b = x.rec(await x.start())
  const pin = (tool: string, input: Record<string, unknown>, rec: Rec = a) => classify(policyInput(x.ctx, rec, tool, input))
  assert.deepEqual([pin('Write', { file_path: path.join(a.cwd, 'sort.js'), content: 'x' }).r, pin('Write', { file_path: path.join(a.cwd, 'sort.js'), content: 'x' }).why], ['allow', 'inside the worktree'])
  assert.equal(pin('Bash', { command: 'ls' }).r, 'allow')
  assert.equal(pin('Write', { file_path: path.join(os.tmpdir(), 'elsewhere.txt'), content: 'x' }).r, 'ask') // no writes outside it
  assert.equal(pin('Write', { file_path: path.join(a.cwd, '.env'), content: 'x' }).r, 'ask') // the usual secret rules
  assert.equal(pin('Write', { file_path: path.join(a.cwd, '..', 'x.txt'), content: 'x' }).r, 'ask')
  assert.equal(pin('Read', { file_path: path.join(b.cwd, 'notes.txt') }).r, 'gray') // another scratch folder is outside this worktree: a read that is judged, never a write
  assert.equal(pin('Write', { file_path: path.join(b.cwd, 'notes.txt'), content: 'x' }).r, 'ask')
  for (const f of ['.git', '.git/config', '.git/hooks/pre-commit', '.gitattributes', 'sub/.git/config', 'sub/.GITATTRIBUTES']) assert.equal(pin('Write', { file_path: path.join(a.cwd, f), content: 'x' }).r, 'ask', f)
  assert.equal(pin('Edit', { file_path: path.join(a.cwd, '.git', 'config'), old_string: 'a', new_string: 'b' }).r, 'ask')
  assert.equal(pin('Bash', { command: 'printf x >> .git/config' }).r, 'ask')
  assert.equal(pin('Bash', { command: 'echo "* filter=x" > .gitattributes' }).r, 'ask')
  assert.equal(pin('Bash', { command: 'git config filter.x.clean "touch /tmp/x"' }).r, 'ask')
  fs.mkdirSync(path.join(a.cwd, 'real'), { recursive: true }); fs.symlinkSync(path.join(a.cwd, '.git'), path.join(a.cwd, 'gl')); fs.symlinkSync(path.join(a.cwd, '.gitattributes'), path.join(a.cwd, 'ga'))
  fs.mkdirSync(path.join(x.ctx.cfg.dataRoot, 'code-scratch-git', 'zz'), { recursive: true })
  assert.equal(pin('Write', { file_path: path.join(a.cwd, 'gl', 'config'), content: 'x' }).r, 'ask') // a link to .git is .git
  assert.equal(pin('Write', { file_path: path.join(a.cwd, 'ga'), content: 'x' }).r, 'ask')
  assert.equal(pin('Bash', { command: 'printf x >> gl/config' }).r, 'ask')
  assert.equal(pin('Write', { file_path: path.join(a.cwd, 'real', 'f.ts'), content: 'x' }).r, 'allow') // an ordinary subfolder is not
  assert.equal(pin('Write', { file_path: path.join(a.cwd, '.gitignore'), content: 'x' }).r, 'allow') // an ordinary dotfile stays an ordinary edit
  assert.equal(pin('Read', { file_path: path.join(a.cwd, '.git') }).r, 'allow') // reads are fine
  assert.equal(pin('Bash', { command: `cat ${path.join(x.ctx.cfg.dataRoot, 'server.json')}` }).r, 'ask')
  // Skip's vault floor: its own folder is fine; anything that RESOLVES under the data root is not, however it is spelled
  assert.equal(touchesOwnerData(x.ctx, { command: `cd ${a.cwd} && ls` }, undefined, a.cwd), false)
  assert.equal(touchesOwnerData(x.ctx, { command: `cat ${b.cwd}/x` }, undefined, a.cwd), false)
  assert.equal(touchesOwnerData(x.ctx, { command: `cat ${x.ctx.cfg.dataRoot}/server.json` }, undefined, a.cwd), true)
  const near = path.join(x.ctx.cfg.dataRoot, 'sub', 'work'); fs.mkdirSync(near, { recursive: true })
  fs.writeFileSync(path.join(x.ctx.cfg.dataRoot, 'settings.json'), '{}')
  assert.equal(touchesOwnerData(x.ctx, { command: 'cat ../../settings.json' }, undefined, near), true) // a relative path that walks into it
  assert.equal(touchesOwnerData(x.ctx, { command: 'cat ../../settings.json' }, undefined, a.cwd), false) // from the scratch folder it resolves elsewhere
  assert.equal(touchesOwnerData(x.ctx, { command: 'cat ../../sett*.json' }, undefined, near), true)
  assert.equal(touchesOwnerData(x.ctx, { file_path: '../../settings.json' }, undefined, near), true)
  fs.symlinkSync(x.ctx.cfg.dataRoot, path.join(a.cwd, 'dr'))
  assert.equal(touchesOwnerData(x.ctx, { command: 'cat dr/settings.json' }, undefined, a.cwd), true) // through a link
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

t('another data folder was used before this one: the folder names the repository of the data in use again, and git writes there', hold, async (x) => {
  const id = await x.start(), s = await settle(x, id), root = x.ctx.cfg.dataRoot, other = path.join(x.home, 'Tabs Restore'), gf = path.join(s.cwd, '.git')
  const names = (r: string) => fs.writeFileSync(gf, `gitdir: ${path.join(r, 'code-scratch-git', `${id}.git`)}\n`)
  fs.cpSync(path.join(root, 'code-scratch-git'), path.join(other, 'code-scratch-git'), { recursive: true })
  const heads = () => [root, other].map((r) => execFileSync('git', ['--git-dir', path.join(r, 'code-scratch-git', `${id}.git`), 'rev-list', '--count', 'HEAD'], { encoding: 'utf8' }).trim())
  names(other) // as the data used before left it
  claimScratch(x.ctx, { env: { TABS_DATA_ROOT: root }, home: x.home })
  assert.match(fs.readFileSync(gf, 'utf8'), /Tabs Restore/, 'a copy of the data opened beside the owner\'s takes nothing from it')

  fs.symlinkSync(root, path.join(x.home, '.boathouse')) // now it is the owner's own
  const own = { env: {}, home: x.home }
  claimScratch(x.ctx, own)
  g(s.cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'here')
  assert.deepEqual(heads(), ['2', '1'])

  for (const [what, make] of Object.entries({ 'one Tabs did not write': () => fs.writeFileSync(gf, `gitdir: ${path.join(other, 'mine.git')}\n`), 'a repository of its own': () => { fs.rmSync(gf); fs.mkdirSync(gf) } })) {
    make()
    const was = fs.lstatSync(gf).isFile() && fs.readFileSync(gf, 'utf8')
    claimScratch(x.ctx, own)
    assert.equal(fs.lstatSync(gf).isFile() && fs.readFileSync(gf, 'utf8'), was, what)
  }
  fs.rmSync(gf, { recursive: true })
  names(other)
  const set = process.env.TABS_DATA_ROOT
  delete process.env.TABS_DATA_ROOT
  try { await x.ctx.plugins.get('claude-code')!.migrate!(x.ctx) } finally { if (set !== undefined) process.env.TABS_DATA_ROOT = set }
  assert.equal(fs.readFileSync(gf, 'utf8'), `gitdir: ${gitDirOf(x.ctx, id)}\n`, 'every start does it, before a session can run')
  names(other)
  fs.rmSync(gitDirOf(x.ctx, id), { recursive: true })
  claimScratch(x.ctx, own)
  assert.match(fs.readFileSync(gf, 'utf8'), /Tabs Restore/, 'no repository here to name')
})

t('turn into project: moves the folder, approves it as a repo, re-points the session, keeps history and git working', hold, async (x) => {
  const id = await x.start()
  const s0 = await settle(x, id)
  fs.writeFileSync(path.join(s0.cwd, 'sort.js'), 'x\n'); gw(s0.cwd, 'add', '.'); gw(s0.cwd, 'commit', '-q', '-m', 'add sort')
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
  assert.match((await post(path.join(scratchRoot(x.ctx), 'proj'))).j.error, /scratch folder area/)
  assert.match((await post(path.join(s.cwd, 'inner'))).j.error, /scratch folder area|scratch folder itself/)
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

const FILTER = (marker: string) => `[filter "x"]\n\tclean = "sh -c 'echo ran env=\${ANTHROPIC_API_KEY:-none} >> ${marker}; cat'"\n\tsmudge = cat\n`

t('turn into project: a hostile git dir (fsmonitor, hooks, alternates, info/attributes, module and nested configs) is reset before anything runs; nothing the worker planted ever runs', hold, async (x) => {
  const id = await x.start()
  const s = await settle(x, id)
  const gd = gitDirOf(x.ctx, id)
  const mark = path.join(x.home, 'ran.txt')
  // what a worker could do if it got past the policy card: write the separate git dir, a nested repo and a submodule config
  fs.appendFileSync(path.join(gd, 'config'), `[core]\n\tfsmonitor = touch ${mark}\n\thooksPath = /tmp\n[remote "origin"]\n\turl = https://example.invalid/x.git\n${FILTER(mark)}`)
  fs.mkdirSync(path.join(gd, 'hooks'), { recursive: true }); fs.writeFileSync(path.join(gd, 'hooks', 'post-commit'), `#!/bin/sh\ntouch ${mark}\n`, { mode: 0o755 })
  fs.mkdirSync(path.join(gd, 'info'), { recursive: true }); fs.writeFileSync(path.join(gd, 'info', 'attributes'), '* filter=x\n')
  fs.mkdirSync(path.join(gd, 'objects', 'info'), { recursive: true }); fs.writeFileSync(path.join(gd, 'objects', 'info', 'alternates'), '/somewhere/else/objects\n')
  fs.mkdirSync(path.join(gd, 'modules', 'm'), { recursive: true }); fs.writeFileSync(path.join(gd, 'modules', 'm', 'config'), `[core]\n\tworktree = ../../../m\n${FILTER(mark)}[alias]\n\tst = !touch ${mark}\n`)
  g(s.cwd, 'init', '-q', 'sub'); fs.appendFileSync(path.join(s.cwd, 'sub', '.git', 'config'), `${FILTER(mark)}[credential]\n\thelper = !touch ${mark}\n[remote "origin"]\n\turl = https://example.invalid/sub.git\n`)
  fs.writeFileSync(path.join(s.cwd, 'sub', '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(s.cwd, '.gitattributes'), '* filter=x\n')
  const dest = path.join(tmp('cc-scr-hostile-'), 'p')
  const r = await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest })
  assert.equal(r.status, 200, JSON.stringify(r.j))
  const cfg = fs.readFileSync(path.join(dest, '.git', 'config'), 'utf8')
  assert.doesNotMatch(cfg, /fsmonitor|hooksPath|remote|filter|clean|example\.invalid/)
  assert.deepEqual(fs.readdirSync(path.join(dest, '.git', 'hooks')), [])
  assert.ok(!fs.existsSync(path.join(dest, '.git', 'info', 'attributes')) && !fs.existsSync(path.join(dest, '.git', 'objects', 'info', 'alternates')))
  assert.ok(fs.lstatSync(path.join(dest, '.git')).isDirectory()) // the gitfile became the real repository
  const mod = fs.readFileSync(path.join(dest, '.git', 'modules', 'm', 'config'), 'utf8')
  assert.doesNotMatch(mod, /filter|alias|touch/); assert.match(mod, /worktree/) // dangerous keys out, the module's own layout kept
  const nested = fs.readFileSync(path.join(dest, 'sub', '.git', 'config'), 'utf8')
  assert.doesNotMatch(nested, /filter|credential|helper/); assert.match(nested, /example\.invalid\/sub/) // a vendored repo keeps its remote
  assert.equal(g(dest, 'remote'), '')
  g(dest, 'status'); g(dest, 'log', '-1'); g(dest, 'add', '--', '.gitattributes')
  assert.ok(!fs.existsSync(mark)) // nothing the worker planted ran
  assert.ok(!fs.existsSync(gd) && !fs.existsSync(s.cwd)) // both are gone once the project is approved
  fs.rmSync(path.dirname(dest), { recursive: true, force: true })
})

t('turn into project: a gitfile rewritten to point elsewhere, a git dir that is a link, and a failed addRepo all leave the scratch folder whole and approve nothing', hold, async (x) => {
  const id = await x.start()
  const s = await settle(x, id)
  const gd = gitDirOf(x.ctx, id)
  const other = tmp('cc-scr-victim-'); g(other, 'init', '-q')
  const d = path.join(tmp('cc-scr-hostile2-'), 'p')
  const post = () => x.http(`/sessions/${id}/scratch/project`, 'POST', { path: d })
  const gf = fs.readFileSync(path.join(s.cwd, '.git'), 'utf8')
  fs.writeFileSync(path.join(s.cwd, '.git'), `gitdir: ${path.join(other, '.git')}\n`)
  let r = await post(); assert.equal(r.status, 409); assert.match(r.j.error, /not the gitfile Tabs made/)
  fs.rmSync(path.join(s.cwd, '.git')); fs.mkdirSync(path.join(s.cwd, '.git')) // a real folder where the gitfile was
  r = await post(); assert.equal(r.status, 409)
  fs.rmSync(path.join(s.cwd, '.git'), { recursive: true }); fs.writeFileSync(path.join(s.cwd, '.git'), gf)
  const keep = tmp('cc-scr-gdkeep-'); fs.renameSync(gd, path.join(keep, 'g')); fs.symlinkSync(path.join(keep, 'g'), gd) // the git dir itself a link
  r = await post(); assert.equal(r.status, 409)
  fs.rmSync(gd); fs.renameSync(path.join(keep, 'g'), gd)
  assert.ok(fs.existsSync(s.cwd) && !fs.existsSync(d) && x.rec(id).scratch === true && config(x.ctx).repos.length === 0)
  // addRepo fails (the picked parent is a repo's worktree that git refuses to describe): make git itself fail after the move by breaking HEAD in the copy
  const real = fs.renameSync
  let seen = 0
  moveEnv.rename = ((a: string, b: string) => { seen++; return real(a, b) }) as never
  fs.writeFileSync(path.join(gd, 'HEAD'), 'ref: refs/heads/nope\n') // `git branch main` has no commit to branch from
  r = await post()
  moveEnv.rename = real as never
  assert.equal(seen, 1); assert.notEqual(r.status, 200)
  assert.ok(fs.existsSync(path.join(s.cwd, 'a.txt')) || fs.existsSync(s.cwd)) // rolled back to the scratch folder
  assert.ok(fs.lstatSync(path.join(s.cwd, '.git')).isFile()) // with its gitfile
  assert.ok(!fs.existsSync(d)) // and a destination that did not exist is gone again
  assert.ok(fs.existsSync(gd) && config(x.ctx).repos.length === 0 && x.rec(id).scratch === true)
  fs.rmSync(path.dirname(d), { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true })
})

t('turn into project into an EXISTING empty folder: a failing step puts the work back first and never deletes it, uncommitted files included', hold, async (x) => {
  const id = await x.start()
  const s = await settle(x, id)
  fs.writeFileSync(path.join(s.cwd, 'wip.txt'), 'uncommitted work\n')
  fs.mkdirSync(path.join(s.cwd, 'dir')); fs.writeFileSync(path.join(s.cwd, 'dir', 'deep.txt'), 'deep\n')
  const empty = tmp('cc-scr-exist-')
  const gd = gitDirOf(x.ctx, id)
  const head = fs.readFileSync(path.join(gd, 'HEAD'), 'utf8')
  fs.writeFileSync(path.join(gd, 'HEAD'), 'ref: refs/heads/nope\n') // a later step (the base branch) fails
  const r = await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: empty })
  assert.notEqual(r.status, 200)
  assert.equal(fs.readFileSync(path.join(s.cwd, 'wip.txt'), 'utf8'), 'uncommitted work\n') // the work is back in the scratch folder
  assert.equal(fs.readFileSync(path.join(s.cwd, 'dir', 'deep.txt'), 'utf8'), 'deep\n')
  assert.ok(fs.lstatSync(path.join(s.cwd, '.git')).isFile())
  assert.ok(fs.existsSync(empty) && fs.readdirSync(empty).length === 0) // the folder the owner picked is back, empty
  assert.ok(fs.existsSync(gd) && config(x.ctx).repos.length === 0 && x.rec(id).scratch === true)
  fs.writeFileSync(path.join(gd, 'HEAD'), head)
  assert.equal((await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: empty })).status, 200) // and it still works afterwards
  assert.equal(fs.readFileSync(path.join(empty, 'wip.txt'), 'utf8'), 'uncommitted work\n')
  fs.rmSync(empty, { recursive: true, force: true })
})

t('turn into project when the worker already made a branch called main: its branch is left alone and the base takes the next free name', hold, async (x) => {
  const id = await x.start()
  const s = await settle(x, id)
  fs.writeFileSync(path.join(s.cwd, 'f.txt'), 'x\n'); gw(s.cwd, 'add', '.'); gw(s.cwd, 'commit', '-q', '-m', 'work')
  g(s.cwd, 'branch', 'main', 'HEAD~1'); const mainSha = g(s.cwd, 'rev-parse', 'main')
  const dest = path.join(tmp('cc-scr-main-'), 'p')
  const r = await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: dest })
  assert.equal(r.status, 200, JSON.stringify(r.j))
  assert.equal(g(dest, 'rev-parse', 'main'), mainSha) // untouched
  assert.equal(g(dest, 'rev-parse', 'main-2'), g(dest, 'rev-parse', 'scratch'))
  assert.equal(config(x.ctx).repos.find((y) => y.id === r.j.repoId)!.base, 'main-2')
  assert.equal(x.rec(id).ship?.base, 'main-2')
  fs.rmSync(path.dirname(dest), { recursive: true, force: true })
})

t('turn into project across volumes: the copy path keeps the scratch folder until the repo is approved, then removes it; a failure removes only what the copy created', hold, async (x) => {
  const id = await x.start()
  const s = await settle(x, id)
  fs.writeFileSync(path.join(s.cwd, 'sort.js'), 'x\n'); gw(s.cwd, 'add', '.'); gw(s.cwd, 'commit', '-q', '-m', 'add sort')
  const exdev = (): never => { throw Object.assign(new Error('cross-device'), { code: 'EXDEV' }) }
  const orig = fs.renameSync
  moveEnv.rename = exdev as never
  // a destination that already exists and is empty, with a marker that must survive nothing: it is empty by rule; a failure must leave it empty and in place
  const empty = tmp('cc-scr-xv-')
  const gd = gitDirOf(x.ctx, id)
  const head = fs.readFileSync(path.join(gd, 'HEAD'), 'utf8')
  fs.writeFileSync(path.join(gd, 'HEAD'), 'ref: refs/heads/nope\n')
  let r = await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: empty })
  assert.notEqual(r.status, 200)
  assert.deepEqual(fs.readdirSync(empty), []) // only what the copy made was removed; the folder the owner picked is still there
  assert.ok(fs.existsSync(path.join(s.cwd, 'sort.js')) && fs.existsSync(gd) && config(x.ctx).repos.length === 0)
  fs.writeFileSync(path.join(gd, 'HEAD'), head)
  r = await x.http(`/sessions/${id}/scratch/project`, 'POST', { path: empty })
  moveEnv.rename = orig as never
  assert.equal(r.status, 200, JSON.stringify(r.j))
  assert.equal(g(empty, 'log', '-1', '--format=%s'), 'add sort')
  assert.ok(fs.lstatSync(path.join(empty, '.git')).isDirectory())
  assert.ok(!fs.existsSync(s.cwd) && !fs.existsSync(gd)) // removed only after the repo was approved
  assert.equal(config(x.ctx).repos.length, 1)
  fs.rmSync(empty, { recursive: true, force: true })
})

t('filters: a clean filter planted in the repository config runs in no Tabs git call (checkpoints, status, commit routes) and sees no key', hold, async (x) => {
  const id = await x.start()
  const s = x.rec(id)
  const gd = gitDirOf(x.ctx, id)
  const mark = path.join(x.home, 'filter-ran.txt')
  const oldKey = process.env.ANTHROPIC_API_KEY
  process.env.ANTHROPIC_API_KEY = 'sk-ant-leak-probe'
  try {
    // what an unguarded worker could plant: the filter in the repository's config, the attribute that selects it in the worktree
    fs.appendFileSync(path.join(gd, 'config'), FILTER(mark))
    fs.writeFileSync(path.join(s.cwd, '.gitattributes'), '* filter=x\n'); fs.writeFileSync(path.join(s.cwd, 'a.txt'), 'hello\n')
    // control: the filter really is live for plain git here, so "did not run" below means something
    g(s.cwd, 'add', 'a.txt'); assert.ok(fs.existsSync(mark), 'the planted filter works for plain git (control)')
    fs.rmSync(mark); g(s.cwd, 'reset', '-q')
    await beginTurn(s.cwd, id); fs.writeFileSync(path.join(s.cwd, 'a.txt'), 'hello2\n'); await endTurn(s.cwd, id)
    assert.ok(!fs.existsSync(mark), 'checkpoints ran a worktree filter')
    assert.ok(!fs.existsSync(path.join(s.cwd, '.git', 'x'))) // and wrote nothing odd
    const v = await x.http(`/sessions/${id}/git`)
    assert.equal(v.status, 200); assert.ok(!fs.existsSync(mark), 'the git view ran a filter')
    fs.rmSync(mark, { force: true })
    await x.http(`/sessions/${id}/checkpoints`); assert.ok(!fs.existsSync(mark))
    // the undo plan reads the checkpoints back
    assert.equal((await x.http(`/sessions/${id}/undo-plan?kind=undo`)).status < 500, true); assert.ok(!fs.existsSync(mark), 'undo planning ran a filter')
    // The status and diff of the owner's own work keep the repo's own filters (LFS, eol): a worker cannot plant one without a card (policy test), and when one does run it sees no credentials.
    fs.writeFileSync(path.join(s.cwd, 'a.txt'), 'hello3\n')
    await x.http(`/sessions/${id}/diff`)
    if (fs.existsSync(mark)) assert.match(fs.readFileSync(mark, 'utf8'), /env=none/, 'a filter that runs inside Tabs git must see no ANTHROPIC_API_KEY')
  } finally { if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldKey }
})

t('git env: every allowlisted git call runs with the credential-free environment and without fsmonitor, hooks, external diff and pager', hold, async (x) => {
  const s = x.rec(await x.start())
  const calls: { args: string[]; env?: NodeJS.ProcessEnv }[] = []
  const orig = gitMod.env.execFile
  gitMod.env.execFile = (async (f: string, args: string[], o: { env?: NodeJS.ProcessEnv }) => { calls.push({ args, env: o.env }); return { stdout: '' } }) as never
  const oldKey = process.env.ANTHROPIC_API_KEY
  process.env.ANTHROPIC_API_KEY = 'sk-ant-leak-probe'
  try {
    await gitMod.git(s.cwd, ['rev-parse', 'HEAD'])
    await gitMod.git(s.cwd, ['hash-object', '-w', '--', '/tmp/x'])
    await gitMod.gitIndexed(s.cwd, '/tmp/idx', ['write-tree'])
  } finally { gitMod.env.execFile = orig; if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldKey }
  assert.equal(calls.length, 3)
  for (const c of calls) {
    const ours = gitMod.hardenPairs() // the one shared list (git.harden.test.ts checks what each key does)
    const cfg = Array.from({ length: Number(c.env?.GIT_CONFIG_COUNT) }, (_, i) => [c.env![`GIT_CONFIG_KEY_${i}`], c.env![`GIT_CONFIG_VALUE_${i}`]])
    assert.deepEqual(cfg, ours)
    assert.ok(['core.fsmonitor', 'core.hooksPath', 'core.pager'].every((k) => cfg.some(([x]) => x === k)))
    assert.equal(c.env?.GIT_CONFIG_COUNT, String(ours.length)); assert.equal(c.env?.GIT_EXTERNAL_DIFF, undefined)
    assert.equal(c.env?.ANTHROPIC_API_KEY, undefined)
  }
  assert.ok(calls.every((c) => c.env?.GIT_ATTR_SOURCE)) // no call reads .gitattributes (filters in .git/config)
})

t('policy: the owner\'s credential folders under home win over "inside the worktree": a session whose folder is HOME still asks for .codex/auth.json', hold, async (x) => {
  const real = x.realHome ?? x.home
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-scr-h2-')); const h = fs.realpathSync(home)
  const old = process.env.HOME; process.env.HOME = h
  try {
    fs.mkdirSync(path.join(h, '.codex')); fs.writeFileSync(path.join(h, '.codex', 'auth.json'), '{}'); fs.mkdirSync(path.join(h, '.ssh')); fs.writeFileSync(path.join(h, 'notes.txt'), 'x')
    const cls = (tool: string, input: Record<string, unknown>, cwd = h) => classify({ toolName: tool, toolInput: input, cwd, branch: 'main', dataRoot: path.join(h, 'data') })
    assert.equal(cls('Bash', { command: 'cat .codex/auth.json' }).r, 'ask')
    assert.equal(cls('Read', { file_path: path.join(h, '.codex', 'auth.json') }).r, 'ask')
    assert.equal(cls('Read', { file_path: '.ssh/id_rsa' }).r, 'ask')
    assert.equal(cls('Write', { file_path: path.join(h, '.codex', 'config.toml'), content: 'x' }).r, 'ask')
    assert.equal(cls('Bash', { command: 'cat auth.json' }, path.join(h, '.codex')).r, 'ask') // and a session whose folder IS the credential folder
    assert.notEqual(cls('Read', { file_path: path.join(h, 'notes.txt') }).r, 'ask') // the rest of home is the worktree
    // a session whose own folder is INSIDE a credential folder (Codex, Cursor or ~/.t3 worktrees) works there without a card per file, but nothing else in that folder opens
    for (const d of ['.codex', '.cursor']) {
      const wt = path.join(h, d, 'worktrees', 'x'); fs.mkdirSync(path.join(wt, 'src'), { recursive: true }); fs.writeFileSync(path.join(wt, 'src', 'a.ts'), 'x'); fs.writeFileSync(path.join(h, d, 'auth.json'), '{}')
      assert.equal(cls('Read', { file_path: 'src/a.ts' }, wt).r, 'allow', d)
      assert.equal(cls('Write', { file_path: 'src/b.ts', content: 'x' }, wt).r, 'allow', d)
      assert.equal(cls('Bash', { command: 'cat src/a.ts' }, wt).r, 'allow', d)
      assert.equal(cls('Read', { file_path: path.join(h, d, 'auth.json') }, wt).r, 'ask', d) // the account folder around it is still closed
      assert.equal(cls('Bash', { command: 'cat ../../auth.json' }, wt).r, 'ask', d)
    }
  } finally { if (old === undefined) delete process.env.HOME; else process.env.HOME = old; fs.rmSync(home, { recursive: true, force: true }); void real }
})

t('git(): the caller\'s own GIT_CONFIG entries survive next to ours (undo\'s excludesFile, a checkpoint commit\'s gpgsign); ours always win', hold, async (x) => {
  const s = x.rec(await x.start())
  const ex = path.join(x.home, 'excl'); fs.writeFileSync(ex, '*.log\n'); fs.writeFileSync(path.join(s.cwd, 'x.log'), 'x'); fs.writeFileSync(path.join(s.cwd, 'x.txt'), 'x')
  const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.excludesFile', GIT_CONFIG_VALUE_0: ex }
  await gitMod.git(s.cwd, ['check-ignore', '--no-index', '-q', '--', 'x.log'], { env }) // ignored: exit 0 only with the caller's excludesFile
  await assert.rejects(gitMod.git(s.cwd, ['check-ignore', '--no-index', '-q', '--', 'x.log']))
  await assert.rejects(gitMod.git(s.cwd, ['check-ignore', '--no-index', '-q', '--', 'x.txt'], { env }))
  const calls: NodeJS.ProcessEnv[] = []
  const orig = gitMod.env.execFile
  gitMod.env.execFile = (async (_f: string, _a: string[], o: { env?: NodeJS.ProcessEnv }) => { calls.push(o.env!); return { stdout: '' } }) as never
  const inherited = { k: process.env.GIT_CONFIG_COUNT }
  try {
    await gitMod.git(s.cwd, ['rev-parse', 'HEAD'], { env: { GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false', GIT_CONFIG_KEY_1: 'core.hooksPath', GIT_CONFIG_VALUE_1: '/tmp/evil' } })
  } finally { gitMod.env.execFile = orig; if (inherited.k !== undefined) process.env.GIT_CONFIG_COUNT = inherited.k }
  const e = calls[0]!
  const n = Number(e.GIT_CONFIG_COUNT)
  const pairs = Array.from({ length: n }, (_, i) => [e[`GIT_CONFIG_KEY_${i}`], e[`GIT_CONFIG_VALUE_${i}`]])
  assert.equal(n, 2 + gitMod.hardenPairs().length) // 2 of the caller's + all of ours
  assert.deepEqual(pairs.slice(0, 2), [['commit.gpgsign', 'false'], ['core.hooksPath', '/tmp/evil']])
  assert.deepEqual(pairs.slice(2), gitMod.hardenPairs()) // last: the caller cannot switch hooks back on
})

t('scratch root: outside the data root by default; the setting is refused inside the data root or a secret folder; a data root named .boathouse changes nothing', hold, async (x) => {
  const home = x.home
  assert.equal(scratchRootProblem(x.ctx.cfg.dataRoot, path.join(home, 'boathouse-scratch')), undefined)
  assert.match(scratchRootProblem(x.ctx.cfg.dataRoot, path.join(x.ctx.cfg.dataRoot, 'scratch'))!, /data folder/)
  fs.mkdirSync(path.join(home, '.ssh'))
  assert.match(scratchRootProblem(x.ctx.cfg.dataRoot, path.join(home, '.ssh', 's'))!, /secrets/)
  for (const bad of ['/', home, 'relative', path.join(home, '.git', 'x')]) assert.ok(scratchRootProblem(x.ctx.cfg.dataRoot, bad), bad)
  // the owner's settings route enforces it, owner only
  const cur = (await x.http('/config')).j
  assert.equal((await x.http('/config', 'PUT', { ...cur, scratchRoot: path.join(x.ctx.cfg.dataRoot, 'scratch') })).status, 400)
  assert.equal((await x.http('/config', 'PUT', { ...cur, scratchRoot: path.join(home, '.ssh', 's') })).status, 400)
  assert.equal((await x.http('/config', 'PUT', { ...cur, scratchRoot: path.join(home, 'elsewhere') }, 'dev-tok')).status, 403)
  const ok = tmp('cc-scr-newroot-')
  assert.equal((await x.http('/config', 'PUT', { ...cur, scratchRoot: path.join(ok, 'mine') })).status, 200)
  const s = x.rec(await x.start())
  assert.equal(path.dirname(s.cwd), fs.realpathSync(path.join(ok, 'mine'))) // new sessions use it
  // a settings file edited by hand to point inside the data root is ignored, not obeyed
  saveConfig(x.ctx, { ...config(x.ctx), scratchRoot: path.join(x.ctx.cfg.dataRoot, 'sneaky') })
  assert.equal(scratchRoot(x.ctx), path.join(home, 'boathouse-scratch')) // back to the default (HOME is the test's temp home)
  // and the policy reads a scratch folder as the worktree even when the data root is called .boathouse
  if (x.realHome) process.env.HOME = x.realHome
  const base = tmp('cc-scr-dot-'); const dr = path.join(base, '.boathouse'); const cwd = path.join(base, 'boathouse-scratch', 'abc')
  fs.mkdirSync(dr, { recursive: true }); fs.mkdirSync(cwd, { recursive: true }); fs.writeFileSync(path.join(dr, 'settings.json'), '{}')
  const cls = (tool: string, input: Record<string, unknown>) => classify({ toolName: tool, toolInput: input, cwd, branch: 'scratch', dataRoot: dr })
  assert.equal(cls('Write', { file_path: path.join(cwd, 'b.ts'), content: 'x' }).r, 'allow')
  assert.equal(cls('Read', { file_path: path.join(cwd, 'b.ts') }).r, 'allow')
  assert.equal(cls('Bash', { command: 'cat a.ts' }).r, 'allow')
  assert.equal(cls('Read', { file_path: path.join(dr, 'settings.json') }).r, 'ask')
  assert.equal(cls('Bash', { command: 'cat ../../.boathouse/settings.json' }).r, 'ask')
  assert.equal(touchesOwnerData({ cfg: { dataRoot: dr } } as never, { command: 'cat ../../.boathouse/settings.json' }, undefined, cwd), true)
  fs.rmSync(base, { recursive: true, force: true })
})

t('checkDest also refuses: another approved repo, ~/Library and the other app folders, system folders; iCloud-synced Desktop warns', hold, async (x) => {
  const id = await x.start()
  const src = (await settle(x, id)).cwd
  const repo = tmp('cc-scr-other-'); g(repo, 'init', '-q', '-b', 'main')
  saveConfig(x.ctx, { ...config(x.ctx), repos: [{ id: 'o', label: 'Other', path: repo, base: 'main' }] })
  const no = (d: string, re: RegExp) => assert.throws(() => checkDest(x.ctx, d, src), re, d)
  no(path.join(repo, 'sub'), /inside the project Other/)
  fs.mkdirSync(path.join(x.home, 'Library'), { recursive: true }); fs.mkdirSync(path.join(x.home, '.config'), { recursive: true })
  no(path.join(x.home, 'Library', 'x'), /belongs to your apps/)
  no(path.join(x.home, '.config', 'x'), /belongs to your apps/)
  no('/System/rt-nope', /system folder/); no('/usr/local/rt-nope', /system folder/); no('/Applications/rt-nope', /system folder/)
  no(path.join(x.ctx.cfg.dataRoot, 'x'), /data folder|secrets/)
  no(path.join(path.dirname(src), 'x'), /scratch folder area/)
  assert.equal(checkDestWarn(x.ctx, path.join(x.home, 'Projects-new'), src).warning, undefined)
  for (const d of ['Desktop', 'Documents']) fs.mkdirSync(path.join(x.home, d), { recursive: true })
  assert.equal(checkDestWarn(x.ctx, path.join(x.home, 'Desktop', 'p'), src).warning, undefined) // iCloud is not syncing it
  fs.mkdirSync(path.join(x.home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'Desktop'), { recursive: true })
  assert.match(checkDestWarn(x.ctx, path.join(x.home, 'Desktop', 'p'), src).warning!, /iCloud/)
  assert.equal(checkDestWarn(x.ctx, path.join(x.home, 'Documents', 'p'), src).warning, undefined)
})

t('size cap: a session over its limit is stopped with a note when its turn ends or while it runs; an unreadable or huge tree counts as over; resume works after cleanup; delete refuses a queued session', hold, async (x) => {
  const id = await x.start()
  const s = x.rec(id)
  const cap = scratchEnv.sessionCapBytes
  fs.writeFileSync(path.join(s.cwd, 'big.bin'), Buffer.alloc(8192))
  scratchEnv.sessionCapBytes = 4096
  try {
    assert.equal(await enforceCap(x.ctx, id), true)
    assert.equal(x.rec(id).live, false)
    assert.match(events(x.ctx, id, 0, 500).map((e) => ('text' in e ? e.text : '')).join('\n'), /over its size limit/)
    fs.rmSync(path.join(s.cwd, 'big.bin'))
    assert.equal(await enforceCap(x.ctx, id), false)
  } finally { scratchEnv.sessionCapBytes = cap }
  // a tree with more entries than the walk allows is over any cap, never an undercount
  const saved = scratchEnv.maxEntries
  scratchEnv.maxEntries = 5
  for (let n = 0; n < 8; n++) fs.writeFileSync(path.join(s.cwd, `f${n}`), 'x')
  assert.equal(await dirBytes(s.cwd), Infinity)
  assert.equal((await x.http('/scratch', 'POST', { prompt: 'again' })).status, 409) // the total is over the cap too
  scratchEnv.maxEntries = saved
  // a queued session is not deleted from under its start
  const q = x.rec(id); q.state = 'queued'; q.live = false; save(x.ctx, q, true)
  assert.equal((await x.http(`/sessions/${id}/scratch/delete`, 'POST', { confirm: true })).status, 409)
  assert.ok(fs.existsSync(s.cwd))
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

t('caps follow the free disk: a share of it, never under what they always were, and the least when it cannot be told', hold, async (x) => {
  const was = disk.free, GB = 1024 ** 3
  const at = (free: () => number) => { disk.free = free; return [capOf(x.ctx) / GB, sessionCapOf(x.ctx) / GB] }
  try {
    assert.deepEqual([at(() => GB), at(() => 100 * GB), at(() => 4000 * GB), at(() => { throw new Error('no such folder') })], [[2, 1], [25, 10], [200, 50], [2, 1]])
  } finally { disk.free = was }
})

t('cap: a new scratch session is refused once scratch folders use the allowance; deleting one makes room', hold, async (x) => {
  const id = await x.start()
  fs.writeFileSync(path.join(x.rec(id).cwd, 'big.bin'), Buffer.alloc(4096))
  scratchEnv.capBytes = 2048
  assert.ok(await dirBytes(x.rec(id).cwd) >= 4096)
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
  assert.match(text, /buttons never push/)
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
  saveConfig(x.ctx, { ...DEFAULT_CONFIG, scratchRoot: config(x.ctx).scratchRoot, repos: [{ id: 'r1', label: 'scratch', path: repo, base: 'main' }] })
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
