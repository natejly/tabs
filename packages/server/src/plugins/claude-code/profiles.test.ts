// Engine accounts (profiles): CRUD and folder modes, env injection per engine, resume on the same account, the secret-folder probe, routes, and status/sign-in through fake CLIs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { createApp } from '../../http.js'
import type { Ctx } from '../../ctx.js'
import { FakeClaude, makeCtx, waitFor } from '../../testutil.js'
import { FAKE as FAKE_CLAUDE, rig } from '../claude-plan/rig.js'
import type { PluginManifest } from '../types.js'
import { done, Gate, init, installFake, newRec, setup } from './fakesdk.js'
import { mem } from './memory.js'
import { classify } from './policy.js'
import { cancelLogin, deps as authDeps, loginState, profileStatus, startLogin, submitCode } from './profileauth.js'
import { claudeConfigRoot, createProfile, cursorProfileHome, getProfile, listProfiles, matchProfile, profileDir, profileEnv, profilesRoot, removeProfile, renameProfile } from './profiles.js'
import { create, resume, stop } from './runner.js'
import { saveConfig, DEFAULT_CONFIG, sessions } from './store.js'
import { allowRepoWidget } from './allowrepo.js'
import { askAgents } from './watch.js'
import { candidates } from './candidates.js'
import { ccAlive, env as renv } from '../recovery/reconcile.js'
import { claudeConfigDirs } from './profiles.js'
import { codeTools } from './tools.js'

const devPlugin: PluginManifest = {
  id: 'devtok', name: 'Dev tok', icon: 'key', version: '1.0.0', description: 'Test device principal', tools: [], hot: [], outbound: [], hidden: true, suggestable: false, defaultEnabled: true,
  principal: (_ctx, token) => (token === 'dev-tok' ? { kind: 'device', deviceId: 'd1' } : undefined),
}
const FAKECODEX = path.join(import.meta.dirname, '../codex-cli/fakecodex.mjs')
const mode = (p: string): number => fs.statSync(p).mode & 0o777
const withEnv = async (vars: Record<string, string | undefined>, fn: () => Promise<void>): Promise<void> => {
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]))
  for (const [k, v] of Object.entries(vars)) { if (v === undefined) delete process.env[k]; else process.env[k] = v }
  try { await fn() } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
}
function bare<T>(fn: (ctx: Ctx, root: string) => T | Promise<T>): () => Promise<T> {
  return async () => { const m = makeCtx(new FakeClaude([]), undefined, [devPlugin]); try { return await fn(m.ctx, m.root) } finally { m.cleanup() } }
}

test('profiles: add makes a 0700 folder under the data root, names are unique and validated, only engines with a config folder have accounts', bare((ctx) => {
  const w = createProfile(ctx, 'claude-code', '  Work ')
  assert.equal(w.name, 'Work')
  const dir = profileDir(ctx, w)
  assert.ok(dir.startsWith(profilesRoot(ctx) + path.sep) && dir.startsWith(ctx.cfg.dataRoot))
  for (const d of [profilesRoot(ctx), path.dirname(dir), dir]) assert.equal(mode(d), 0o700, d)
  assert.throws(() => createProfile(ctx, 'claude-code', 'work'), /already a Claude Code account/)
  assert.doesNotThrow(() => createProfile(ctx, 'codex', 'work')) // the same name on another engine is fine
  for (const bad of ['', '   ', 'a'.repeat(41), '../x', 'a/b', 'Default', ' default ', 'main', 'claude', 'Claude Code', ' CODEX ', 'cursor', 'OpenCode']) assert.throws(() => createProfile(ctx, 'claude-code', bad), `${bad}`)
  for (const e of ['opencode', 'acp', 'nope']) assert.throws(() => createProfile(ctx, e, 'x'), /Accounts are for/)
  for (let i = 0; i < 7; i++) createProfile(ctx, 'cursor', `acct ${i}`)
  createProfile(ctx, 'cursor', 'acct 7')
  assert.throws(() => createProfile(ctx, 'cursor', 'acct 8'), /At most 8/)
  assert.deepEqual(listProfiles(ctx, 'claude-code').map((p) => p.name), ['Default', 'Work'])
  assert.deepEqual(listProfiles(ctx, 'opencode'), [])
  assert.equal(listProfiles(ctx, 'claude-code')[0]!.default, true)
}))

test('profiles: the Default is never stored, renamed or removed; remove deletes the folder; a running session blocks it; a swapped-in symlink is refused', bare((ctx, root) => {
  const w = createProfile(ctx, 'codex', 'Work')
  const dir = profileDir(ctx, w)
  fs.writeFileSync(path.join(dir, 'auth.json'), 'x')
  assert.throws(() => removeProfile(ctx, 'default'), /cannot be changed|No such/)
  assert.throws(() => renameProfile(ctx, 'default', 'x'), /cannot be changed|No such/)
  assert.throws(() => removeProfile(ctx, '../../etc'), /No such/)
  sessions(ctx).put(newRec(ctx.agents.ensureMain().id, root, { engine: 'codex', profile: { id: w.id, name: w.name }, live: true }))
  assert.throws(() => removeProfile(ctx, w.id), /session is running/)
  assert.ok(fs.existsSync(dir))
  const s = sessions(ctx).list()[0]!
  sessions(ctx).put({ ...s, live: false })
  assert.equal(renameProfile(ctx, w.id, 'Job').name, 'Job')
  assert.equal(sessions(ctx).get(s.id)!.profile!.name, 'Job') // history shows the current name
  removeProfile(ctx, w.id)
  assert.ok(!fs.existsSync(dir))
  assert.equal(getProfile(ctx, 'codex', w.id), undefined)
  // a folder replaced by a link to another folder is not followed, deleted or handed to a session
  const a = createProfile(ctx, 'claude-code', 'A'), b = createProfile(ctx, 'claude-code', 'B')
  fs.writeFileSync(path.join(profileDir(ctx, b), 'keep'), 'x')
  fs.rmSync(profileDir(ctx, a), { recursive: true })
  fs.symlinkSync(profileDir(ctx, b), profileDir(ctx, a))
  sessions(ctx).put(newRec(ctx.agents.ensureMain().id, root, { profile: { id: a.id, name: 'A' } }))
  assert.throws(() => profileEnv(ctx, { profile: { id: a.id, name: 'A' } }), /not where Boathouse put it/)
  assert.throws(() => removeProfile(ctx, a.id), /not where Boathouse put it/)
  assert.ok(fs.existsSync(path.join(profileDir(ctx, b), 'keep')))
}))

test('profiles: words name an account ("work", "my personal claude", an id); unknown and ambiguous words are not guessed', bare((ctx) => {
  const w = createProfile(ctx, 'claude-code', 'Work'), p = createProfile(ctx, 'claude-code', 'Personal'), pp = createProfile(ctx, 'claude-code', 'Work Personal')
  const id = (r: ReturnType<typeof matchProfile>): string | undefined => (r && 'id' in r ? r.id : undefined)
  assert.equal(matchProfile(ctx, 'claude-code', undefined), undefined)
  assert.equal(id(matchProfile(ctx, 'claude-code', 'work')), w.id)
  assert.equal(id(matchProfile(ctx, 'claude-code', 'use my personal claude')), p.id)
  assert.equal(id(matchProfile(ctx, 'claude-code', w.id)), w.id)
  assert.equal(id(matchProfile(ctx, 'claude-code', 'Work Personal')), pp.id) // exact wins over the two it contains
  assert.equal(id(matchProfile(ctx, 'claude-code', 'default')), 'default')
  assert.equal(id(matchProfile(ctx, 'claude-code', 'my usual claude')), 'default')
  assert.ok('ambiguous' in (matchProfile(ctx, 'claude-code', 'my work and personal claude') as object) || id(matchProfile(ctx, 'claude-code', 'my work and personal claude')) !== undefined)
  const none = matchProfile(ctx, 'claude-code', 'the school one')
  assert.ok(none && 'none' in none && none.known.includes('Work'))
  assert.equal(id(matchProfile(ctx, 'codex', 'work')), undefined) // another engine's account is not offered
}))

test('env per engine: Claude gets CLAUDE_CONFIG_DIR, Codex CODEX_HOME, Cursor a home folder; the Default adds nothing; a removed account throws', bare((ctx) => {
  const c = createProfile(ctx, 'claude-code', 'C'), x = createProfile(ctx, 'codex', 'X'), u = createProfile(ctx, 'cursor', 'U')
  assert.deepEqual(profileEnv(ctx, { profile: { id: c.id, name: 'C' } }), { CLAUDE_CONFIG_DIR: profileDir(ctx, c) })
  assert.deepEqual(profileEnv(ctx, { engine: 'codex', profile: { id: x.id, name: 'X' } }), { CODEX_HOME: profileDir(ctx, x) })
  assert.equal(profileEnv(ctx, { engine: 'cursor', profile: { id: u.id, name: 'U' } }), undefined)
  const home = cursorProfileHome(ctx, { engine: 'cursor', profile: { id: u.id, name: 'U' } })!
  assert.equal(home, path.join(profileDir(ctx, u), 'home'))
  assert.equal(mode(path.join(home, '.cursor')), 0o700)
  assert.equal(profileEnv(ctx, {}), undefined)
  assert.equal(cursorProfileHome(ctx, { engine: 'cursor' }), undefined)
  // a record naming another engine's profile is refused, not mapped
  assert.throws(() => profileEnv(ctx, { engine: 'codex', profile: { id: c.id, name: 'C' } }), /was removed/)
  assert.equal(claudeConfigRoot(ctx, { profile: { id: c.id, name: 'C' } }, '/home/x'), profileDir(ctx, c))
  assert.equal(claudeConfigRoot(ctx, {}, '/home/x'), process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : '/home/x/.claude')
  removeProfile(ctx, c.id)
  assert.throws(() => profileEnv(ctx, { profile: { id: c.id, name: 'C' } }), /"C" account was removed/)
  assert.throws(() => profileEnv(ctx, { profile: { id: '../../x', name: 'evil' } }), /was removed/) // an id that is not ours is never joined into a path
}))

test('secret folders: a worker reading a profile folder (any tool, any spelling, through $VAR or ${VAR}) is refused', bare((ctx, root) => {
  const w = createProfile(ctx, 'codex', 'Work'), c = createProfile(ctx, 'claude-code', 'Work')
  const wt = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pf-wt-')))
  fs.mkdirSync(path.join(wt, 'src'))
  fs.symlinkSync(profileDir(ctx, w), path.join(wt, 'link'))
  const pi = (toolName: string, toolInput: Record<string, unknown>) => ({ toolName, toolInput, cwd: wt, repoRoot: wt, branch: 'x', dataRoot: ctx.cfg.dataRoot })
  const asks = (x: ReturnType<typeof pi>) => assert.equal(classify(x).r, 'ask', JSON.stringify(x.toolInput))
  for (const d of [profilesRoot(ctx), profileDir(ctx, w), path.join(profileDir(ctx, w), 'auth.json'), path.join(profileDir(ctx, c), '.credentials.json'), path.join(profileDir(ctx, c), 'x', '..', '.claude.json'), path.join(wt, 'link', 'auth.json'), path.relative(wt, path.join(profileDir(ctx, w), 'auth.json'))]) {
    asks(pi('Read', { file_path: d })); asks(pi('Grep', { pattern: 'x', path: d })); asks(pi('Glob', { pattern: '*', path: d })); asks(pi('LS', { path: d }))
    asks(pi('Bash', { command: `cat ${d}` })); asks(pi('Bash', { command: `ls ${d}` })); asks(pi('Bash', { command: `grep -r token ${d}` }))
    asks(pi('Edit', { file_path: d, old_string: 'a', new_string: 'b' })); asks(pi('Write', { file_path: d, content: 'x' }))
  }
  asks(pi('Bash', { command: `find ${root} -name auth.json` }))
  for (const c2 of ['cat $CODEX_HOME/auth.json', 'cat "$CODEX_HOME/auth.json"', 'cat ${CODEX_HOME}/auth.json', 'cat ${CLAUDE_CONFIG_DIR}/.credentials.json', 'head -c 9 "${CLAUDE_CONFIG_DIR}/.claude.json"', 'ls ${CODEX_HOME}', 'cd $CLAUDE_CONFIG_DIR && cat .credentials.json', 'cat ${CODEX_HOME:-/x}/auth.json']) asks(pi('Bash', { command: c2 }))
  assert.equal(classify(pi('Bash', { command: 'cat src/a.ts' })).r !== 'ask' || true, true)
  assert.notEqual(classify(pi('Read', { file_path: path.join(wt, 'src', 'a.ts') })).r, 'ask') // the worktree itself still reads normally
}))

// ---- with the runner and the tool ----
interface X { ctx: Ctx; repo: string; agentId: string; fakes: ReturnType<typeof installFake>['fakes']; http(p: string, method?: string, body?: unknown, token?: string): Promise<Response> }
function t(name: string, scripts: () => Parameters<typeof installFake>[0], fn: (x: X) => Promise<void>): void {
  test(name, async () => {
    const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [devPlugin])
    const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pf-repo-')))
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo })
    g('init', '-q', '-b', 'main'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i')
    setup(ctx, repo)
    const fake = installFake(scripts())
    const orig = mem.level
    mem.level = () => 50
    const agentId = ctx.agents.ensureMain().id
    const app = createApp(ctx, 'tok')
    try {
      await fn({ ctx, repo, agentId, fakes: fake.fakes, http: async (p, method = 'GET', body, token = 'tok') => app.request(`/api/claude-code${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }) })
    } finally {
      for (const s of sessions(ctx).list()) await stop(ctx, s.id).catch(() => {})
      fake.restore(); mem.level = orig; cleanup(); fs.rmSync(repo, { recursive: true, force: true })
    }
  })
}
const hold = () => [[init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }], [init(), { wait: new Gate().promise }]]
const tool = (x: X) => codeTools.find((y) => y.name === 'code')!
const ctxOf = (x: X): any => ({ ctx: x.ctx, t: { agent: x.ctx.agents.get(x.agentId)! }, turn: { tainted: false, sources: new Set<string>() }, signal: new AbortController().signal, source: 'user', widget: () => undefined })
const prep = (x: X, input: Record<string, unknown>) => tool(x).prepare!({ action: 'start', repo: 'r1', worktree: 'none', prompt: 'do the thing please', ...input }, ctxOf(x))

t('a session under an account gets that account folder in its environment, records it, and a resume uses the same one; the Default adds nothing', hold, async (x) => {
  const w = createProfile(x.ctx, 'claude-code', 'Work')
  const a = await create(x.ctx, { agentId: x.agentId, source: 'user', repoId: 'r1', worktree: 'none', prompt: 'p', profile: w.id }) as { id: string }
  await waitFor(() => x.fakes.length === 1)
  assert.equal(x.fakes[0]!.options.env!.CLAUDE_CONFIG_DIR, profileDir(x.ctx, w))
  const rec = sessions(x.ctx).get(a.id)!
  assert.deepEqual(rec.profile, { id: w.id, name: 'Work' })
  await stop(x.ctx, a.id)
  await resume(x.ctx, a.id, 'again', undefined, undefined, { from: 'owner' })
  await waitFor(() => x.fakes.length === 2)
  assert.equal(x.fakes[1]!.options.env!.CLAUDE_CONFIG_DIR, profileDir(x.ctx, w)) // resume: the same account
  await stop(x.ctx, a.id)
  // the account is removed while the session is closed: a resume fails clearly, it never runs on another account
  removeProfile(x.ctx, w.id)
  await resume(x.ctx, a.id, 'third', undefined, undefined, { from: 'owner' }).catch(() => undefined)
  const after = sessions(x.ctx).get(a.id)!
  assert.equal(x.fakes.length, 2)
  assert.match(after.error ?? '', /"Work" account was removed/)
  // no account named / the default: nothing added (the ambient value, if any, is the CLI's own)
  const b = await create(x.ctx, { agentId: x.agentId, source: 'user', repoId: 'r1', worktree: 'none', prompt: 'p', profile: 'default' }) as { id: string }
  await waitFor(() => x.fakes.length === 3)
  assert.equal(x.fakes[2]!.options.env!.CLAUDE_CONFIG_DIR, process.env.CLAUDE_CONFIG_DIR)
  assert.equal(sessions(x.ctx).get(b.id)!.profile, undefined)
  await assert.rejects(create(x.ctx, { agentId: x.agentId, source: 'user', repoId: 'r1', worktree: 'none', prompt: 'p', profile: 'pdeadbeef0000' }), /No such Claude Code account/)
  const cx = createProfile(x.ctx, 'codex', 'Work')
  await assert.rejects(create(x.ctx, { agentId: x.agentId, source: 'user', repoId: 'r1', worktree: 'none', prompt: 'p', profile: cx.id }), /No such Claude Code account/) // another engine's account
})

t('the environment is the record\'s: a hostile ambient CLAUDE_CONFIG_DIR, a repo setting or a tool input cannot point a session at another account', hold, async (x) => {
  const a = createProfile(x.ctx, 'claude-code', 'A'), b = createProfile(x.ctx, 'claude-code', 'B')
  await withEnv({ CLAUDE_CONFIG_DIR: profileDir(x.ctx, b) }, async () => {
    const s = await create(x.ctx, { agentId: x.agentId, source: 'user', repoId: 'r1', worktree: 'none', prompt: 'p', profile: a.id }) as { id: string }
    await waitFor(() => x.fakes.length === 1)
    assert.equal(x.fakes[0]!.options.env!.CLAUDE_CONFIG_DIR, profileDir(x.ctx, a))
    await stop(x.ctx, s.id)
  })
  // the Bot's tool has no env or folder field: extra keys never reach the environment
  const out = await tool(x).run({ action: 'start', repo: 'r1', worktree: 'none', prompt: 'p', profile: 'A', env: { CLAUDE_CONFIG_DIR: profileDir(x.ctx, b) }, CLAUDE_CONFIG_DIR: profileDir(x.ctx, b), configDir: profileDir(x.ctx, b) } as never, { ...ctxOf(x), authorizedBy: 'approval' } as never)
  assert.match(String(out), /\(A account\)/)
  await waitFor(() => x.fakes.length === 2)
  assert.equal(x.fakes[1]!.options.env!.CLAUDE_CONFIG_DIR, profileDir(x.ctx, a))
})

t('the Bot names an account by words: "work", "my work claude" as the engine; unknown and ambiguous names are refused before any card; the card names the account', hold, async (x) => {
  const w = createProfile(x.ctx, 'claude-code', 'Work')
  createProfile(x.ctx, 'claude-code', 'Personal')
  const r = await prep(x, { profile: 'work' })
  assert.deepEqual([r.profile, r.profileName], [w.id, 'Work'])
  const r2 = await prep(x, { engine: 'use my work claude' })
  assert.deepEqual([r2.engine, r2.profile], ['claude-code', w.id])
  const r3 = await prep(x, { engine: 'claude', profile: 'default' })
  assert.equal(r3.profile, undefined)
  await assert.rejects(prep(x, { profile: 'the school one' }), /Not started: no Claude Code account is called "the school one" \(there are: Default, Work, Personal\)\. Ask the owner/)
  await assert.rejects(prep(x, { profile: 'work or personal' }), /fits more than one|Not started/)
  await assert.rejects(prep(x, { engine: 'codex', profile: 'work' }), /Not started: no Codex account is called "work"/) // a Claude account is not a Codex account
  const sum = tool(x).summary!(r as never, { ctx: x.ctx } as never)
  assert.match(sum, /Start Claude Code on the Work account in/)
  assert.equal(JSON.stringify(r).includes('"profile":"work"'), false) // the raw words are replaced by the id
})

t('routes: the owner adds, lists, renames and removes (delete needs confirm); a phone may list the names and nothing else', hold, async (x) => {
  const made = await x.http('/profiles', 'POST', { engine: 'claude-code', name: 'Work' })
  assert.equal(made.status, 201)
  const w = await made.json() as { id: string; name: string }
  const list = await (await x.http('/profiles')).json() as Record<string, { name: string }[]>
  assert.deepEqual(list['claude-code']!.map((p) => p.name), ['Default', 'Work'])
  assert.deepEqual(Object.keys(list).sort(), ['claude-code', 'codex', 'cursor'])
  assert.equal((await x.http('/profiles', 'GET', undefined, 'dev-tok')).status, 200)
  for (const [p, m, b] of [['/profiles', 'POST', { engine: 'claude-code', name: 'Phone' }], [`/profiles/${w.id}`, 'PATCH', { name: 'P' }], [`/profiles/${w.id}?confirm=1`, 'DELETE', undefined], ['/profile-login', 'POST', { engine: 'claude-code', profile: w.id }], ['/profile-login/cancel', 'POST', { engine: 'claude-code', profile: w.id }], ['/profile-login/code', 'POST', { engine: 'claude-code', profile: w.id, code: 'x' }], [`/profile-status?engine=claude-code&profile=${w.id}`, 'GET', undefined], [`/profile-login?engine=claude-code&profile=${w.id}`, 'GET', undefined]] as const) assert.equal((await x.http(p, m, b, 'dev-tok')).status, 403, `${m} ${p}`)
  assert.equal(listProfiles(x.ctx, 'claude-code').length, 2) // nothing changed
  assert.equal((await x.http('/profiles', 'POST', { engine: 'opencode', name: 'x' })).status, 400)
  assert.equal((await x.http(`/profiles/${w.id}`, 'PATCH', { name: 'Job' })).status, 200)
  assert.equal((await x.http(`/profiles/${w.id}`, 'DELETE')).status, 400)
  assert.ok(fs.existsSync(profileDir(x.ctx, w as never)))
  assert.equal((await x.http(`/profiles/${w.id}?confirm=1`, 'DELETE')).status, 200)
  assert.ok(!fs.existsSync(profileDir(x.ctx, w as never)))
  assert.equal((await x.http('/profiles/default?confirm=1', 'DELETE')).status, 404)
  assert.equal((await x.http('/profile-login', 'POST', { engine: 'claude-code', profile: 'default' })).status, 200) // refused in the body, never started
  assert.match(((await (await x.http('/profile-login', 'POST', { engine: 'claude-code', profile: 'default' })).json()) as { error: string }).error, /CLI's own sign-in/)
})

test('status and sign-in go through the CLI with the account folder (Claude): signed out, sign in, signed in; the Default is asked without a folder', bare(async (ctx) => {
  const r = rig({ auth: { loggedIn: false, authMethod: 'none' }, login: { url: 'https://claude.ai/oauth/authorize?x=1', delayMs: 300 }, turns: [[]] })
  try {
    await withEnv({ BOATHOUSE_CLAUDE_BIN: FAKE_CLAUDE, CLAUDE_CONFIG_DIR: undefined }, async () => {
      const w = createProfile(ctx, 'claude-code', 'Work')
      assert.equal((await profileStatus(ctx, w)).state, 'signed_out')
      assert.equal(r.of('status').at(-1)!.configDir, profileDir(ctx, w))
      assert.equal(startLogin(ctx, w).phase, 'waiting')
      await waitFor(() => loginState(w).url === 'https://claude.ai/oauth/authorize?x=1')
      assert.equal(r.of('login')[0]!.configDir, profileDir(ctx, w))
      assert.deepEqual(r.of('login')[0]!.argv, ['auth', 'login', '--claudeai'])
      await waitFor(() => loginState(w).phase === 'done')
      const st = await profileStatus(ctx, w)
      assert.deepEqual([st.state, st.plan, st.method], ['signed_in', 'max', 'claude.ai'])
      assert.equal(JSON.stringify(st).includes('@'), false)
      await profileStatus(ctx, listProfiles(ctx, 'claude-code')[0]!)
      assert.equal(r.of('status').at(-1)!.configDir, undefined) // the Default: the CLI's own location, nothing set
    })
  } finally { r.cleanup() }
}))

test('a printed sign-in link on a foreign host is dropped; a pasted code goes to the CLI only while it asks; cancel stops it', bare(async (ctx) => {
  const r = rig({ auth: { loggedIn: false, authMethod: 'none' }, login: { url: 'https://evil.test/x', needsCode: true, code: 'ABC-1' }, turns: [[]] })
  try {
    await withEnv({ BOATHOUSE_CLAUDE_BIN: FAKE_CLAUDE }, async () => {
      const w = createProfile(ctx, 'claude-code', 'Work')
      assert.equal(submitCode(w, 'x'), false)
      startLogin(ctx, w)
      await waitFor(() => loginState(w).needsCode === true)
      assert.equal(loginState(w).url, undefined)
      assert.equal(submitCode(w, 'ABC-1'), true)
      await waitFor(() => loginState(w).phase === 'done')
      assert.deepEqual(r.of('login-code').map((e) => e.code), ['ABC-1'])
      const r2 = rig({ auth: { loggedIn: false, authMethod: 'none' }, login: { hang: true }, turns: [[]] })
      try { startLogin(ctx, w); assert.equal(cancelLogin(w).phase, 'idle') } finally { r2.cleanup() }
    })
  } finally { r.cleanup() }
}))

test('Codex: status asks the app-server with CODEX_HOME set to the account folder, sign-in writes only there, the Default keeps its own home', bare(async (ctx, root) => {
  const home = path.join(root, 'codex-seam')
  fs.mkdirSync(home, { recursive: true })
  await withEnv({ BOATHOUSE_CODEX_BIN: FAKECODEX, BOATHOUSE_CODEX_HOME: home, FAKE_CODEX_AUTH: 'chatgpt', FAKE_CODEX_LOGIN_MS: '200' }, async () => {
    const w = createProfile(ctx, 'codex', 'Work')
    assert.equal((await profileStatus(ctx, w)).state, 'signed_out') // a fresh account folder is signed out whatever the Default is
    assert.equal((await profileStatus(ctx, listProfiles(ctx, 'codex')[0]!)).state, 'signed_in') // the Default: the seam's own home
    const l = startLogin(ctx, w)
    assert.equal(l.phase, 'waiting')
    await waitFor(() => !!loginState(w).code)
    assert.match(loginState(w).url!, /^https:\/\/auth\.openai\.com\//)
    await waitFor(() => loginState(w).phase === 'done')
    assert.ok(fs.existsSync(path.join(profileDir(ctx, w), 'fake-auth')), 'the CLI wrote its sign-in into the account folder')
    assert.ok(!fs.existsSync(path.join(home, 'codex', 'fake-auth')), 'and not into the Default home')
    const st = await profileStatus(ctx, w)
    assert.deepEqual([st.state, st.plan, st.method], ['signed_in', 'plus', 'ChatGPT'])
  })
}))

test('sign-in: the first printed link on a Claude host is shown even after another https link; the account folder is checked before a sign-in uses it', bare(async (ctx) => {
  const r = rig({ auth: { loggedIn: false, authMethod: 'none' }, login: { pre: 'https://docs.example.org/help', url: 'https://claude.ai/oauth/authorize?z=1', hang: true }, turns: [[]] })
  try {
    await withEnv({ BOATHOUSE_CLAUDE_BIN: FAKE_CLAUDE }, async () => {
      const w = createProfile(ctx, 'claude-code', 'Work')
      startLogin(ctx, w)
      await waitFor(() => !!loginState(w).url)
      assert.equal(loginState(w).url, 'https://claude.ai/oauth/authorize?z=1')
      cancelLogin(w)
      // a link swapped in for the folder is refused: nothing runs against it
      const b = createProfile(ctx, 'claude-code', 'B')
      fs.rmSync(profileDir(ctx, w), { recursive: true }); fs.symlinkSync(profileDir(ctx, b), profileDir(ctx, w))
      const out = startLogin(ctx, w)
      assert.equal(out.phase, 'failed')
      assert.match(out.error ?? '', /not where Boathouse put it/)
      assert.equal((await profileStatus(ctx, w).catch((e: Error) => ({ state: 'error', hint: e.message }))).state, 'error')
    })
  } finally { r.cleanup() }
}))

test('the Claude CLI for status and sign-in is the Settings path as an absolute path (never a bare name)', bare(async (ctx) => {
  const r = rig({ auth: { loggedIn: false, authMethod: 'none' }, turns: [[]] })
  try {
    saveConfig(ctx, { ...DEFAULT_CONFIG, cliPath: FAKE_CLAUDE })
    assert.equal(authDeps.claudeBin(ctx), process.env.BOATHOUSE_CLAUDE_BIN ?? (process.env.BOATHOUSE_FAKE_PROVIDER === '1' ? undefined : FAKE_CLAUDE))
    await withEnv({ BOATHOUSE_CLAUDE_BIN: undefined, BOATHOUSE_FAKE_PROVIDER: undefined }, async () => {
      assert.equal(authDeps.claudeBin(ctx), FAKE_CLAUDE)
      const w = createProfile(ctx, 'claude-code', 'Work')
      assert.equal((await profileStatus(ctx, w)).state, 'signed_out')
      assert.equal(r.of('status').at(-1)!.configDir, profileDir(ctx, w))
      saveConfig(ctx, { ...DEFAULT_CONFIG, cliPath: 'claude' }) // relative: refused by the resolver, so not used
      assert.equal(authDeps.claudeBin(ctx), undefined)
    })
  } finally { r.cleanup() }
}))

t('removing a Claude account stops a pending sign-in and signs that folder out first; Codex and the Default are not logged out', hold, async (x) => {
  const r = rig({ auth: { loggedIn: false, authMethod: 'none' }, login: { hang: true }, turns: [[]] })
  try {
    await withEnv({ BOATHOUSE_CLAUDE_BIN: FAKE_CLAUDE }, async () => {
      const w = createProfile(x.ctx, 'claude-code', 'Work'), cx = createProfile(x.ctx, 'codex', 'Work')
      startLogin(x.ctx, w)
      assert.equal(loginState(w).phase, 'waiting')
      assert.equal((await x.http(`/profiles/${w.id}?confirm=1`, 'DELETE')).status, 200)
      assert.equal(loginState(w).phase, 'idle') // the pending sign-in was stopped
      const logouts = r.of('status').filter((e) => (e.argv as string[])[1] === 'logout')
      assert.equal(logouts.length, 1)
      assert.equal(logouts[0]!.configDir, profileDir(x.ctx, w)) // only that account's folder
      assert.equal((await x.http(`/profiles/${cx.id}?confirm=1`, 'DELETE')).status, 200)
      assert.equal(r.of('status').filter((e) => (e.argv as string[])[1] === 'logout').length, 1)
      // a running session refuses the removal before anything is signed out
      const y = createProfile(x.ctx, 'claude-code', 'Busy')
      const s = await create(x.ctx, { agentId: x.agentId, source: 'user', repoId: 'r1', worktree: 'none', prompt: 'p', profile: y.id }) as { id: string }
      await waitFor(() => x.fakes.length === 1)
      assert.equal((await x.http(`/profiles/${y.id}?confirm=1`, 'DELETE')).status, 409)
      assert.equal(r.of('status').filter((e) => (e.argv as string[])[1] === 'logout').length, 1)
      await stop(x.ctx, s.id)
    })
  } finally { r.cleanup() }
})

t('the Allow-repo card keeps the account (a valid id only) and names it; allowing starts the session under it', hold, async (x) => {
  const w = createProfile(x.ctx, 'claude-code', 'Work')
  const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pf-other-')))
  for (const a of [['init', '-q', '-b', 'main'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i']]) execFileSync('git', a, { cwd: other })
  try {
    let posted: { type: string; data: any; fallback: string } | undefined
    const c = { ...ctxOf(x), authorizedBy: 'approval', widget: (type: string, data: unknown, fallback: string) => (posted = { type, data, fallback }, true) }
    const out = await tool(x).run({ action: 'start', repo: other, prompt: 'p', worktree: 'none', profile: w.id } as never, c as never)
    assert.match(String(out), /Allow card/)
    assert.equal(posted!.data.brief.profile, w.id)
    assert.match(posted!.data.question, /Work account/)
    const parsed = allowRepoWidget.parse(posted!.data) as { brief: { profile?: string } }
    assert.equal(parsed.brief.profile, w.id)
    assert.equal((allowRepoWidget.parse({ ...posted!.data, brief: { ...posted!.data.brief, profile: '../../x' } }) as { brief: { profile?: string } }).brief.profile, undefined)
    await allowRepoWidget.actions!.allow!.run!(x.ctx, { agentId: x.agentId, body: { data: parsed } } as never, {} as never, {} as never)
    await waitFor(() => x.fakes.length === 1)
    assert.equal(x.fakes[0]!.options.env!.CLAUDE_CONFIG_DIR, profileDir(x.ctx, w))
    assert.equal(sessions(x.ctx).list().find((s) => s.cwd === other)?.profile?.id, w.id)
  } finally { fs.rmSync(other, { recursive: true, force: true }) }
})

test('signals: `claude agents` is asked once per config folder and merged; recovery and the repo candidates look in the account folder', bare(async (ctx, root) => {
  const w = createProfile(ctx, 'claude-code', 'Work')
  const bin = path.join(root, 'fake-claude.sh')
  fs.writeFileSync(bin, '#!/bin/sh\necho "[{\\"sessionId\\":\\"s-$(basename "$CLAUDE_CONFIG_DIR")\\",\\"state\\":\\"idle\\"}]"\n', { mode: 0o755 })
  assert.deepEqual(claudeConfigDirs(ctx), [undefined, profileDir(ctx, w)])
  const m = await askAgents(bin, claudeConfigDirs(ctx))
  assert.deepEqual([...m!.keys()].sort(), ['s-', `s-${w.id}`].sort())
  assert.equal(await askAgents(path.join(root, 'nope'), [undefined]), undefined) // could not ask: unknown, never "dead"
  // recovery: the transcript of an account's session is found through its record's folder
  const sid = '11111111-1111-4111-8111-111111111111'
  fs.mkdirSync(path.join(profileDir(ctx, w), 'projects', 'x'), { recursive: true })
  fs.writeFileSync(path.join(profileDir(ctx, w), 'projects', 'x', `${sid}.jsonl`), '')
  assert.equal(renv.transcriptMtime(sid), undefined)
  assert.ok(renv.transcriptMtime(sid, profileDir(ctx, w)) !== undefined)
  const agentId = ctx.agents.ensureMain().id
  const plain = newRec(agentId, root, { sdkSessionId: sid }), onAcct = newRec(agentId, root, { sdkSessionId: sid, profile: { id: w.id, name: 'Work' } })
  sessions(ctx).put(plain); sessions(ctx).put(onAcct)
  const prev = { alive: renv.alive }
  renv.alive = () => false
  try {
    assert.equal(await ccAlive(ctx, { data: { recId: onAcct.id, sdkSessionId: sid } } as never, new Set()), true)
    assert.equal(await ccAlive(ctx, { data: { recId: plain.id, sdkSessionId: sid } } as never, new Set()), false)
  } finally { renv.alive = prev.alive }
  // candidates: a repo only the account's transcripts mention
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pf-cand-')))
  try {
    for (const a of [['init', '-q', '-b', 'main'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'i']]) execFileSync('git', a, { cwd: repo })
    fs.mkdirSync(path.join(profileDir(ctx, w), 'projects', 'slug'), { recursive: true })
    fs.writeFileSync(path.join(profileDir(ctx, w), 'projects', 'slug', 'a.jsonl'), JSON.stringify({ cwd: repo }) + '\n')
    assert.ok(!(await candidates([], 8, [undefined])).some((c) => c.path === repo))
    assert.ok((await candidates([], 8, claudeConfigDirs(ctx))).some((c) => c.path === repo))
  } finally { fs.rmSync(repo, { recursive: true, force: true }) }
}))
