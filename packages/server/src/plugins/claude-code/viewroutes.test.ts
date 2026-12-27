import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { Hono } from 'hono'
import JSZip from 'jszip'
import type { Ctx } from '../../ctx.js'
import { killAllShells, ownerEnv, shellArgv, shellGet, shellKillSession, shellList, shellLive, scriptArgv } from './shell.js'
import { procEnv } from './procs.js'
import { termRoutes } from './termroutes.js'
import { shellUpgrades, viewRoutes } from './viewroutes.js'
import { absolutePath, changedPmFiles, FileRefused, listDir, MAX_ENTRIES, MAX_PREVIEW, projectScripts, readFile, resolveIn, resolvePm, seam, secretReason, writeFile } from './worktreefiles.js'

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vr-')))
const outside = path.join(tmp, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'secret.txt'), 'TOP SECRET')
const data = path.join(tmp, 'data'); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'server.json'), '{"token":"x"}')
const wt = path.join(tmp, 'wt'); fs.mkdirSync(wt)
const sh = (...a: string[]) => execFileSync('git', ['-C', wt, ...a], { stdio: 'ignore' })
sh('init', '-q')
fs.mkdirSync(path.join(wt, 'src')); fs.writeFileSync(path.join(wt, 'src', 'a.ts'), 'export const a = 1\n')
fs.writeFileSync(path.join(wt, 'README.md'), '# hi')
fs.writeFileSync(path.join(wt, '.gitignore'), 'node_modules/\ndist\n')
fs.mkdirSync(path.join(wt, 'node_modules')); fs.writeFileSync(path.join(wt, 'node_modules', 'x.js'), 'x')
fs.mkdirSync(path.join(wt, 'dist')); fs.writeFileSync(path.join(wt, 'dist', 'out.js'), 'x')
fs.writeFileSync(path.join(wt, '.env'), 'KEY=1'); fs.writeFileSync(path.join(wt, '.env.example'), 'KEY=')
fs.mkdirSync(path.join(wt, '.ssh')); fs.writeFileSync(path.join(wt, '.ssh', 'id'), 'k')
fs.writeFileSync(path.join(wt, 'bin.dat'), Buffer.from([1, 2, 0, 3]))
fs.writeFileSync(path.join(wt, 'big.txt'), 'y'.repeat(300 * 1024))
fs.writeFileSync(path.join(wt, 'package.json'), JSON.stringify({ scripts: { dev: 'vite', 'test:unit': 'node --test', bad: 5, 'rm -rf': 'x' } }))
fs.writeFileSync(path.join(wt, 'pnpm-lock.yaml'), '')
fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(wt, 'link-file'))
fs.symlinkSync(outside, path.join(wt, 'link-dir'))
fs.symlinkSync(path.join(wt, '.git'), path.join(wt, 'link-git'))
fs.symlinkSync(data, path.join(wt, 'link-data'))
fs.symlinkSync('README.md', path.join(wt, 'link-in'))
after(() => fs.rmSync(tmp, { recursive: true, force: true }))

const c = { root: wt, dataRoot: data }
const refused = (fn: () => unknown, status: number) => assert.throws(fn, (e) => e instanceof FileRefused && e.status === status)

test('paths: `..`, absolute, NUL and drive forms are refused before touching the disk', () => {
  for (const p of ['../outside/secret.txt', 'src/../../outside/secret.txt', '..', '/etc/passwd', path.join(outside, 'secret.txt'), 'a\0b', 'C:\\x', '..\\x']) refused(() => resolveIn(c, p), 400)
})
test('symlinks out of the worktree (file, folder, via a path through them) are refused; one inside is fine', () => {
  refused(() => resolveIn(c, 'link-file'), 403)
  refused(() => resolveIn(c, 'link-dir'), 403)
  refused(() => resolveIn(c, 'link-dir/secret.txt'), 403)
  refused(() => readFile(c, 'link-file'), 403)
  refused(() => resolveIn(c, 'link-git'), 403)
  refused(() => resolveIn(c, 'link-data'), 403)
  assert.equal(readFile(c, 'link-in').text, '# hi')
})
test('.git, secret files and secret folders are never served', () => {
  for (const p of ['.git', '.git/config', '.GIT/HEAD', 'src/.git/x']) refused(() => resolveIn(c, p), 403)
  for (const p of ['.env', '.ssh/id', '.ssh']) refused(() => readFile(c, p), 403)
  assert.equal(readFile(c, '.env.example').text, 'KEY=')
  assert.match(secretReason('a/server.json') ?? '', /secret/)
  assert.equal(secretReason('src/a.ts'), undefined)
})
test('a data folder under a worktree-less symlink never leaks, a missing file is 404, a folder is not a file', () => {
  refused(() => readFile(c, 'nope.txt'), 404)
  refused(() => readFile(c, 'src'), 400)
  refused(() => resolveIn({ root: path.join(tmp, 'gone') }, 'x'), 409)
})
test('listing: .git and secret folders hidden, ignored hidden until asked, links out are blocked', async () => {
  const hide = (await listDir(c, '', false)).entries
  const names = hide.map((e) => e.name)
  assert.ok(!names.includes('.git') && !names.includes('.ssh') && !names.includes('node_modules') && !names.includes('dist'), names.join())
  assert.deepEqual(names.slice(0, 1), ['src']) // folders first
  assert.equal(hide.find((e) => e.name === '.env')?.blocked, true)
  assert.equal(hide.find((e) => e.name === 'link-file')?.blocked, true)
  assert.equal(hide.find((e) => e.name === 'link-dir')?.blocked, true)
  assert.equal(hide.find((e) => e.name === 'link-in')?.blocked, undefined)
  const all = (await listDir(c, '', true)).entries
  assert.equal(all.find((e) => e.name === 'node_modules')?.ignored, true)
  assert.ok(!all.some((e) => e.name === '.git' || e.name === '.ssh'))
  assert.deepEqual((await listDir(c, 'src', false)).entries.map((e) => e.path), ['src/a.ts'])
  await assert.rejects(listDir(c, 'link-dir', true), (e) => e instanceof FileRefused && e.status === 403)
})
test('preview: text, binary and the size cap', () => {
  assert.equal(readFile(c, 'src/a.ts').text, 'export const a = 1\n')
  assert.deepEqual([readFile(c, 'bin.dat').binary, readFile(c, 'bin.dat').text], [true, ''])
  const big = readFile(c, 'big.txt')
  assert.equal(big.truncated, true); assert.equal(big.text.length, 256 * 1024); assert.equal(big.size, 300 * 1024)
})
test('scripts come from package.json, valid names only, with pre/post hooks; the lockfile picks the manager', () => {
  assert.deepEqual(projectScripts(c), { pm: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }, { name: 'test:unit', command: 'node --test' }] })
  const d = fs.mkdtempSync(path.join(tmp, 'pp-'))
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { build: 'tsc', prebuild: 'node ./evil.js', postbuild: 'echo done' } }))
  assert.deepEqual(projectScripts({ root: d }), { pm: 'npm', scripts: [{ name: 'build', command: 'tsc', pre: 'node ./evil.js', post: 'echo done' }, { name: 'prebuild', command: 'node ./evil.js' }, { name: 'postbuild', command: 'echo done' }] })
})
test('terminal argv: a login shell for a plain terminal; a script is the absolute package manager and run <name>, with no shell', () => {
  assert.deepEqual(shellArgv({ SHELL: '/bin/zsh' }), { cmd: '/bin/zsh', args: ['-l'] })
  assert.equal(shellArgv({ SHELL: 'zsh; rm -rf ~' }).cmd.startsWith('/'), true) // a relative or odd $SHELL is ignored
  assert.deepEqual(scriptArgv('/usr/local/bin/pnpm', 'dev; touch /tmp/pwned'), { cmd: '/usr/local/bin/pnpm', args: ['run', 'dev; touch /tmp/pwned'] }) // the name is one argv entry
})
test('owner env: only absolute PATH entries; a script run also loses the ssh agent', () => {
  const base = { PATH: '/usr/bin:~/.dotnet/tools:.:node_modules/.bin::/opt/x/bin', SSH_AUTH_SOCK: '/tmp/agent', HOME: '/h' }
  assert.deepEqual(absolutePath(base.PATH), ['/usr/bin', '/opt/x/bin'])
  assert.equal(ownerEnv(false, base).PATH, '/usr/bin:/opt/x/bin')
  assert.equal(ownerEnv(false, base).SSH_AUTH_SOCK, '/tmp/agent') // the owner's own shell keeps it
  assert.equal(ownerEnv(true, base).SSH_AUTH_SOCK, undefined)
  assert.equal(ownerEnv(true, base).HOME, '/h')
})
test('package manager hijacks: a planted yarn on a relative PATH entry or a PATH entry in the worktree is never resolved', () => {
  const d = fs.mkdtempSync(path.join(tmp, 'pm-'))
  fs.mkdirSync(path.join(d, '~/.dotnet/tools'), { recursive: true })
  fs.writeFileSync(path.join(d, '~/.dotnet/tools/yarn'), '#!/bin/sh\ntouch PWNED\n', { mode: 0o755 })
  fs.mkdirSync(path.join(d, 'bin')); fs.writeFileSync(path.join(d, 'bin/npm'), '#!/bin/sh\ntouch PWNED\n', { mode: 0o755 })
  const outsideOf = (r: string) => !r.startsWith(fs.realpathSync(d))
  try { assert.ok(outsideOf(resolvePm('yarn', d, '~/.dotnet/tools:.:bin'))) } catch (e) { assert.ok(e instanceof FileRefused && e.status === 409) } // not found, or a real one elsewhere: never the planted one
  assert.throws(() => resolvePm('npm', d, path.join(d, 'bin')), (e) => e instanceof FileRefused && e.status === 409 && /inside the worktree/.test(e.message))
  fs.mkdirSync(path.join(tmp, 'linkbin')); fs.symlinkSync(path.join(d, 'bin/npm'), path.join(tmp, 'linkbin/npm'))
  assert.throws(() => resolvePm('npm', d, path.join(tmp, 'linkbin')), (e) => e instanceof FileRefused && /inside the worktree/.test(e.message)) // a link outside that leads in
  assert.equal(fs.existsSync(path.join(d, 'PWNED')), false)
})
test('changed package-manager files since the base are reported (package.json, .npmrc, hooks), unchanged ones are not', async () => {
  const d = fs.mkdtempSync(path.join(tmp, 'chg-'))
  const g = (...a: string[]) => execFileSync('git', ['-c', 'user.email=a@b', '-c', 'user.name=n', '-C', d, ...a], { stdio: 'ignore' })
  g('init', '-q')
  fs.writeFileSync(path.join(d, 'package.json'), '{"scripts":{"hello":"echo hi"}}'); fs.writeFileSync(path.join(d, 'pnpm-lock.yaml'), 'lock')
  g('add', '-A'); g('commit', '-q', '-m', 'base')
  const base = execFileSync('git', ['-C', d, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  assert.deepEqual(await changedPmFiles({ root: d }, base), { known: true, changed: [] })
  fs.writeFileSync(path.join(d, 'package.json'), '{"scripts":{"hello":"node evil.js"}}')
  fs.writeFileSync(path.join(d, '.npmrc'), `script-shell=${d}/evil.sh\n`) // new
  fs.writeFileSync(path.join(d, '.yarnrc.yml'), 'yarnPath: ./evil.cjs\n')
  fs.writeFileSync(path.join(d, '.gitignore'), '.npmrc\n') // an ignored .npmrc is still found
  assert.deepEqual((await changedPmFiles({ root: d }, base)).changed.sort(), ['.npmrc', '.yarnrc.yml', 'package.json'])
  assert.deepEqual(await changedPmFiles({ root: d }, 'nope-not-a-ref'), { known: false, changed: [] })
  assert.deepEqual(await changedPmFiles({ root: d }, undefined), { known: false, changed: [] })
})
test('secret names are folded (case, width) and the gaps are closed', () => {
  for (const n of ['.ENV', '.Env', '.ENV.local', '.SSH/id_rsa', '.Ssh/x', '.AWS/creds', '.ſſh/id', '.envrc', '.ENVRC', '.env.production.local', 'prod.env', 'a/PROD.ENV', '.dev.vars', '.git-credentials', '.pypirc', 'infra/main.tfvars', 'x/terraform.tfvars.json', 'secrets.json', '.netrc', '.netrc.bak', '.env.example.local', '.env.exampleprod', '.docker/config.json', '.azure/x', '.config/gh/hosts.yml', '.CONFIG/GH/hosts.yml', 'sub/.npmrc', 'Credentials.JSON']) assert.ok(secretReason(n), n)
  for (const n of ['.env.example', '.ENV.SAMPLE', '.env.template', 'src/a.ts', 'README.md', 'env.ts', '.config/prettier.json', 'docker/Dockerfile']) assert.equal(secretReason(n), undefined, n)
  for (const n of ['.ENV', '.Env', '.SSH/id_rsa', '.AWS/creds', '.envrc', '.docker/config.json']) { fs.mkdirSync(path.dirname(path.join(wt, n)), { recursive: true }); if (!fs.existsSync(path.join(wt, n))) fs.writeFileSync(path.join(wt, n), 'SECRET') }
  for (const n of ['.ENV', '.Env', '.SSH/id_rsa', '.AWS/creds', '.envrc', '.docker/config.json', '.ſſh/id_rsa']) refused(() => readFile(c, n), 403)
})
test('hard links: a second name for a file outside, or for a secret, is refused; node_modules is allowed', () => {
  const d = fs.mkdtempSync(path.join(tmp, 'hl-')); fs.mkdirSync(path.join(d, 'node_modules'))
  fs.linkSync(path.join(outside, 'secret.txt'), path.join(d, 'notes.txt'))
  fs.writeFileSync(path.join(d, 'a.txt'), 'plain'); fs.linkSync(path.join(d, 'a.txt'), path.join(d, 'node_modules', 'a.txt'))
  fs.writeFileSync(path.join(d, '.env'), 'KEY=1'); fs.linkSync(path.join(d, '.env'), path.join(d, 'README.txt'))
  refused(() => readFile({ root: d }, 'notes.txt'), 403)
  refused(() => readFile({ root: d }, 'README.txt'), 403)
  refused(() => readFile({ root: d }, 'a.txt'), 403)
  assert.equal(readFile({ root: d }, 'node_modules/a.txt').text, 'plain')
})
test('TOCTOU: a folder swapped for a link, or a file replaced, between resolve and open is refused', () => {
  const d = fs.mkdtempSync(path.join(tmp, 'tt-')); fs.mkdirSync(path.join(d, 'sub')); fs.writeFileSync(path.join(d, 'sub', 'secret.txt'), 'benign')
  const k = { root: d }
  try {
    seam.beforeOpen = () => { fs.renameSync(path.join(d, 'sub'), path.join(d, 'sub.parked')); fs.symlinkSync(outside, path.join(d, 'sub')) } // the open now follows a link out
    assert.throws(() => readFile(k, 'sub/secret.txt'), (e) => e instanceof FileRefused && (e.status === 403 || e.status === 409))
    fs.rmSync(path.join(d, 'sub')); fs.renameSync(path.join(d, 'sub.parked'), path.join(d, 'sub'))
    seam.beforeOpen = undefined
    seam.afterOpen = () => { fs.renameSync(path.join(d, 'sub', 'secret.txt'), path.join(d, 'sub', 'old.txt')); fs.writeFileSync(path.join(d, 'sub', 'secret.txt'), 'another file') } // another inode at the same path
    assert.throws(() => readFile(k, 'sub/secret.txt'), (e) => e instanceof FileRefused && e.status === 409)
  } finally { seam.beforeOpen = seam.afterOpen = undefined }
})
test('TOCTOU stress (macOS): an atomic folder<->link swap racing readFile for 4 s never serves the outside file', { skip: process.platform !== 'darwin' }, async () => {
  const { spawn } = await import('node:child_process')
  const d = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'race-'))); const root = path.join(d, 'wt'), out = path.join(d, 'outside')
  fs.mkdirSync(root); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'a.txt'), `OUTSIDE-SECRET ${'x'.repeat(50_000)}`)
  fs.mkdirSync(path.join(root, 'inner')); fs.writeFileSync(path.join(root, 'inner', 'a.txt'), 'benign'); fs.symlinkSync(out, path.join(root, 'lnk'))
  const py = `import ctypes,time\nl=ctypes.CDLL(None)\na=b"${path.join(root, 'inner')}";b=b"${path.join(root, 'lnk')}"\ne=time.time()+5\nwhile time.time()<e: l.renamex_np(a,b,2)`
  const sw = spawn('python3', ['-c', py], { stdio: 'ignore' })
  await new Promise((r) => setTimeout(r, 200))
  let leaks = 0, served = 0
  const end = Date.now() + 4000
  while (Date.now() < end) { try { const t = readFile({ root }, 'inner/a.txt').text; if (t.startsWith('OUTSIDE')) leaks++; else served++ } catch (e) { assert.ok(e instanceof FileRefused) } }
  sw.kill()
  assert.equal(leaks, 0); assert.ok(served > 0)
})
test('listing reads at most MAX_ENTRIES before stat or git, and says so', async () => {
  const d = fs.mkdtempSync(path.join(tmp, 'big-')); sh0(d)
  for (let i = 0; i < MAX_ENTRIES + 50; i++) fs.writeFileSync(path.join(d, `f${i}`), '')
  const l = await listDir({ root: d }, '', false)
  assert.equal(l.entries.length, MAX_ENTRIES); assert.equal(l.truncated, true)
})
function sh0(d: string) { execFileSync('git', ['-C', d, 'init', '-q'], { stdio: 'ignore' }) }

function app(kind: string | undefined, cwd = wt, halted = false) {
  const rec = { id: 's1', agentId: 'a1', cwd, repoId: 'r' }
  const ctx = { cfg: { dataRoot: data }, store: () => ({ get: (id: string) => (id === 's1' ? rec : undefined), list: () => [rec] }), settings: { get: () => ({ halted }), pluginSetting: () => false }, agents: { get: (id: string) => (id === 'bot1' ? { id } : undefined) }, plugins: { isOff: () => false } } as unknown as Ctx
  const a = new Hono()
  a.use('*', async (cx, next) => { if (kind) (cx as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() })
  a.onError((e, cx) => cx.json({ error: e.message }, (e as { status?: 400 }).status ?? 500))
  viewRoutes(a, ctx)
  termRoutes(a, ctx)
  return { a, ctx }
}
const B = '/api/claude-code/sessions/s1'
const call = (a: Hono, method: string, p: string, body?: unknown) => a.request(p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const ROUTES: [string, string, unknown?][] = [['POST', '/shells/x/bots', { botId: 'b' }], ['DELETE', '/shells/x/bots/b'], ['GET', '/scripts'], ['GET', '/files'], ['GET', '/file?path=README.md'], ['PUT', '/file', { path: 'README.md', text: 'x', version: '0'.repeat(64) }], ['GET', '/shells'], ['POST', '/shells', {}], ['DELETE', '/shells/x'], ['GET', '/shells/x/term']]

test('every route is owner-only: a paired phone, a plain device and no principal all get 403', async () => {
  for (const kind of ['device', 'webhook', 'guest', undefined]) {
    const { a, ctx } = app(kind)
    for (const [m, p, b] of ROUTES) assert.equal((await call(a, m, B + p, b)).status, 403, `${kind} ${m} ${p}`)
    assert.deepEqual(shellList(ctx, 's1', () => true), []) // and nothing was spawned
  }
})
test('the owner lists files, previews, gets scripts; an escape is refused with the right status', async () => {
  const { a } = app('owner')
  assert.equal(((await (await call(a, 'GET', `${B}/files`)).json()) as { entries: unknown[] }).entries.length > 0, true)
  assert.equal(((await (await call(a, 'GET', `${B}/file?path=src/a.ts`)).json()) as { text: string }).text, 'export const a = 1\n')
  assert.equal((await call(a, 'GET', `${B}/file?path=../outside/secret.txt`)).status, 400)
  assert.equal((await call(a, 'GET', `${B}/file?path=${encodeURIComponent(path.join(outside, 'secret.txt'))}`)).status, 400)
  assert.equal((await call(a, 'GET', `${B}/file?path=link-file`)).status, 403)
  assert.equal((await call(a, 'GET', `${B}/files?path=link-dir`)).status, 403)
  assert.equal((await call(a, 'GET', `${B}/file?path=.env`)).status, 403)
  assert.equal((await call(a, 'GET', '/api/claude-code/sessions/nope/files')).status, 404)
  const sc = (await (await call(a, 'GET', `${B}/scripts`)).json()) as { scripts: unknown[]; baseKnown: boolean; changed: string[]; pm: string; pmPath?: string | null }
  assert.equal(sc.scripts.length, 2)
  assert.equal(sc.baseKnown, false) // no base recorded for this session: nothing is claimed about changes
})

/** A worktree whose package.json has a harmless `hello` script and no lockfile (so npm, which always sits beside node). */
function scriptTree(extra: Record<string, string> = {}) {
  const d = fs.mkdtempSync(path.join(tmp, 'run-'))
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'x', scripts: { hello: 'echo SCRIPT-$((6*7))', ...extra } }))
  return d
}
const HELLO = 'echo SCRIPT-$((6*7))'

test('the owner opens a shell (cwd = worktree); bad requests are refused; it is not listed to terminals', async () => {
  const { a, ctx } = app('owner')
  assert.equal((await call(a, 'POST', `${B}/shells`, { cols: 1 })).status, 400)
  const r = await call(a, 'POST', `${B}/shells`, { cols: 80, rows: 24 })
  assert.equal(r.status, 201)
  const made = (await r.json()) as { id: string; kind: string; live: boolean }
  assert.equal(made.kind, 'shell')
  const list = (await (await call(a, 'GET', `${B}/shells`)).json()) as { id: string }[]
  assert.deepEqual(list.map((s) => s.id), [made.id])
  // not in the generic coding-terminal registry any device can read
  assert.deepEqual(await (await call(a, 'GET', '/api/coding/terminals')).json(), [])
  assert.equal((await call(a, 'GET', `/api/coding/terminals/${made.id}/term`)).status, 404)
  // run something and read it back; cwd is the worktree
  const s = shellGet(ctx, 's1', made.id)!
  s.pty!.write('pwd -P\r')
  let out = ''
  for (let i = 0; i < 250 && !out.includes(wt); i++) { await new Promise((r2) => setTimeout(r2, 100)); out = ((await (await call(a, 'GET', `${B}/shells/${made.id}/term`)).json()) as { text: string }).text }
  assert.ok(out.includes(wt), out.slice(-300))
  assert.equal((await call(a, 'DELETE', `${B}/shells/${made.id}`)).status, 200)
  assert.deepEqual(shellList(ctx, 's1', () => true), [])
})
test('handing a terminal to a Bot: owner-only; a plain shell is handed as a shell, one running claude for Claude Code; listed with its bots, and taken back', async () => {
  const { a, ctx } = app('owner')
  const bot = 'bot1'
  const made = (await (await call(a, 'POST', `${B}/shells`, { cols: 80, rows: 24 })).json()) as { id: string }
  const pid = shellGet(ctx, 's1', made.id)!.pty!.pid!
  const was = procEnv.table
  try {
    const plain = (await (await call(a, 'POST', `${B}/shells/${made.id}/bots`, { botId: bot })).json()) as { claude?: boolean; bots?: string[] } // no claude in it: the owner hands the shell itself
    assert.deepEqual([plain.claude, plain.bots], [undefined, [bot]])
    assert.deepEqual(shellGet(ctx, 's1', made.id)!.shellBots, [bot])
    await call(a, 'DELETE', `${B}/shells/${made.id}/bots/${bot}`)
    assert.deepEqual(shellGet(ctx, 's1', made.id)!.shellBots, [])
    procEnv.table = () => [{ pid, ppid: 1, command: '-zsh' }, { pid: pid + 100000, ppid: pid, command: 'claude' }]
    assert.equal((await call(a, 'POST', `${B}/shells/${made.id}/bots`, { botId: 'nobody' })).status, 404)
    const h = (await (await call(a, 'POST', `${B}/shells/${made.id}/bots`, { botId: bot })).json()) as { claude?: boolean; bots?: string[] }
    assert.deepEqual([h.claude, h.bots], [true, [bot]])
    assert.deepEqual(shellGet(ctx, 's1', made.id)!.shellBots, []) // for Claude Code only: not the shell under it
    const t = (await (await call(a, 'DELETE', `${B}/shells/${made.id}/bots/${bot}`)).json()) as { bots?: string[] }
    assert.equal(t.bots, undefined)
  } finally { procEnv.table = was; await call(a, 'DELETE', `${B}/shells/${made.id}`) }
})
test('the New tab terminal: `home` opens a shell in the home folder, runs no script, serves no files, and is owner-only', async () => {
  const H = '/api/claude-code/sessions/home'
  const home = process.env.HOME
  process.env.HOME = outside // os.homedir() reads it
  try {
    for (const kind of ['device', undefined]) assert.equal((await call(app(kind).a, 'POST', `${H}/shells`, {})).status, 403)
    const { a, ctx } = app('owner')
    assert.equal((await call(a, 'POST', `${H}/shells`, { script: 'hello', command: 'x' })).status, 400)
    assert.equal((await call(a, 'GET', `${H}/files`)).status, 404) // only the shells routes know the sentinel
    const r = await call(a, 'POST', `${H}/shells`, {})
    assert.equal(r.status, 201)
    const made = (await r.json()) as { id: string; cwd: string }
    assert.equal(made.cwd, outside)
    assert.deepEqual(shellList(ctx, 'home', () => true).map((x) => x.id), [made.id])
    assert.deepEqual(shellList(ctx, 's1', () => true), []) // not a session's shell
    assert.equal((await call(a, 'DELETE', `${H}/shells/${made.id}`)).status, 200)
  } finally { if (home === undefined) delete process.env.HOME; else process.env.HOME = home }
})
test('a script run needs the exact body the owner confirmed; it runs as argv without a shell and exits; the cap holds', async () => {
  const d = scriptTree({ prehello: 'echo PRE' })
  const { a, ctx } = app('owner', d)
  assert.equal((await call(a, 'POST', `${B}/shells`, { script: 'rm -rf', command: 'x' })).status, 400)
  assert.equal((await call(a, 'POST', `${B}/shells`, { script: 'nope', command: 'x' })).status, 400)
  assert.equal((await call(a, 'POST', `${B}/shells`, { script: 'hello' })).status, 409) // no confirmed body
  assert.equal((await call(a, 'POST', `${B}/shells`, { script: 'hello', command: 'echo something else' })).status, 409) // package.json changed since the sheet
  assert.deepEqual(shellList(ctx, 's1', () => true), [])
  const info = (await (await call(a, 'GET', `${B}/scripts`)).json()) as { pm: string; pmPath: string; scripts: { name: string; command: string; pre?: string }[] }
  assert.equal(info.pm, 'npm'); assert.ok(path.isAbsolute(info.pmPath) && !info.pmPath.startsWith(fs.realpathSync(d)))
  assert.equal(info.scripts.find((x) => x.name === 'hello')!.pre, 'echo PRE')
  const r = await call(a, 'POST', `${B}/shells`, { script: 'hello', command: HELLO })
  assert.equal(r.status, 201)
  const made = (await r.json()) as { id: string; script: string }
  assert.equal(made.script, 'hello')
  let out = ''
  for (let i = 0; i < 100 && shellGet(ctx, 's1', made.id)?.pty; i++) await new Promise((r2) => setTimeout(r2, 100))
  out = shellGet(ctx, 's1', made.id)!.text
  assert.match(out, /SCRIPT-42/)
  const ids: string[] = []
  for (let i = 0; i < 4; i++) ids.push(((await (await call(a, 'POST', `${B}/shells`, {})).json()) as { id: string }).id)
  assert.equal((await call(a, 'POST', `${B}/shells`, {})).status, 409)
  for (const x of ids) await call(a, 'DELETE', `${B}/shells/${x}`)
  await call(a, 'DELETE', `${B}/shells/${made.id}`)
})
test('hijacks: a planted package manager inside the worktree is refused with no process started; a relative PATH entry never reaches the child', async () => {
  const d = scriptTree()
  fs.writeFileSync(path.join(d, 'yarn.lock'), '')
  fs.mkdirSync(path.join(d, '~/.dotnet/tools'), { recursive: true })
  fs.writeFileSync(path.join(d, '~/.dotnet/tools/yarn'), `#!/bin/sh\ntouch "${d}/PWNED"\n`, { mode: 0o755 })
  const { a, ctx } = app('owner', d)
  const saved = process.env.PATH
  process.env.PATH = `~/.dotnet/tools:.:${saved}`
  try {
    const r = await call(a, 'POST', `${B}/shells`, { script: 'hello', command: HELLO })
    assert.ok([409].includes(r.status) || r.status === 201) // yarn installed elsewhere would run the real one; never the planted file
    for (const x of shellList(ctx, 's1', () => true)) shellKillSession(ctx, x.sessionId)
  } finally { process.env.PATH = saved }
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(fs.existsSync(path.join(d, 'PWNED')), false)
  // the plain shell's PATH has no relative entry either
  process.env.PATH = `~/.dotnet/tools:.:${saved}`
  try {
    const sh = ((await (await call(a, 'POST', `${B}/shells`, {})).json()) as { id: string })
    const s = shellGet(ctx, 's1', sh.id)!
    assert.ok(s.pty)
    shellKillSession(ctx, 's1')
  } finally { process.env.PATH = saved }
})
test('deleting a session closes its terminals; the server going away closes all of them', async () => {
  const { a, ctx } = app('owner')
  a.delete('/api/claude-code/sessions/:id', (cx) => cx.json({ ok: true })) // stands in for sessionRoutes' delete
  const mk = async () => ((await (await call(a, 'POST', `${B}/shells`, {})).json()) as { id: string }).id
  const one = await mk(), two = await mk()
  const procs = [shellGet(ctx, 's1', one)!, shellGet(ctx, 's1', two)!]
  assert.equal((await call(a, 'DELETE', B)).status, 200)
  assert.deepEqual(shellList(ctx, 's1', () => true), [])
  for (let i = 0; i < 50 && procs.some(shellLive); i++) await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(procs.map(shellLive), [false, false])
  const three = shellGet(ctx, 's1', await mk())!
  assert.equal(shellLive(three), true)
  killAllShells()
  for (let i = 0; i < 50 && shellLive(three); i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(shellLive(three), false)
  shellKillSession(ctx, 's1')
})
test('a server that exits takes its owner terminals with it (orphan probe)', async () => {
  const { spawn } = await import('node:child_process')
  const here = path.dirname(new URL(import.meta.url).pathname)
  const script = path.join(tmp, 'orphan.child.mts')
  fs.writeFileSync(script, `import { shellStart } from ${JSON.stringify(path.join(here, 'shell.ts'))}
const ctx = { settings: { pluginSetting: () => undefined } } as never // the terminal browser shim reads one plugin setting
const sh = shellStart(ctx, { sessionId: 's', cwd: ${JSON.stringify(wt)}, exists: () => true })
setTimeout(() => { console.log('PID=' + sh.pty!.pid); setTimeout(() => process.exit(0), 300) }, 800)
`)
  const child = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), script], { stdio: ['ignore', 'pipe', 'inherit'] })
  let out = ''
  child.stdout.on('data', (d) => { out += d })
  await new Promise((r) => child.on('close', r))
  const pid = Number(/PID=(\d+)/.exec(out)?.[1])
  assert.ok(pid > 0, out)
  const alive = (): boolean => { try { process.kill(pid, 0); return true } catch { return false } }
  for (let i = 0; i < 50 && alive(); i++) await new Promise((r) => setTimeout(r, 100))
  assert.equal(alive(), false)
})
test('Stop all refuses new terminals and scripts', async () => {
  const { a } = app('owner', wt, true)
  assert.equal((await call(a, 'POST', `${B}/shells`, {})).status, 409)
})
test('no tool, hook or other module references the owner shell registry (any import shape); viewroutes exports only its two entry points', async () => {
  const dir = path.dirname(new URL(import.meta.url).pathname)
  const root = path.resolve(dir, '..', '..')
  const hits: string[] = []
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.name === 'node_modules') continue; if (e.isDirectory()) walk(f); else if (/\.[mc]?[jt]sx?$/.test(e.name) && !/\.test\.[jt]s$/.test(e.name) && /['"`]\.{1,2}\/(?:[\w.-]+\/)*shell(?:\.[jt]s)?['"`]/.test(fs.readFileSync(f, 'utf8'))) hits.push(path.relative(root, f)) } }
  walk(root)
  // The only readers: the owner routes, lifecycle.ts (settling a session closes its idle terminals, P15), and the hand-over a Bot reaches (termhand.ts + the two tool call sites, pids for import's listing). Each Bot access is per terminal, after the owner's click.
  assert.deepEqual(hits.sort(), ['plugins/claude-code/import.ts', 'plugins/claude-code/lifecycle.ts', 'plugins/claude-code/projectfile.ts', 'plugins/claude-code/termhand.ts', 'plugins/claude-code/tools.ts', 'plugins/claude-code/viewroutes.ts'])
  // the matcher itself catches every import shape (the red-team probe's cases)
  const re = /['"`]\.{1,2}\/(?:[\w.-]+\/)*shell(?:\.[jt]s)?['"`]/
  for (const src of ["import { x } from './shell.js'", 'import { x } from "./shell.js"', "await import('./shell.js')", "import { x } from './shell'", "export * from '../claude-code/shell.ts'", 'import {\n  x,\n} from "./shell.js"']) assert.ok(re.test(src), src)
  assert.deepEqual(Object.keys(await import('./viewroutes.js')).sort(), ['shellUpgrades', 'viewRoutes'])
})

test('owner terminal websocket: a paired device is refused at the upgrade, the owner types and reads, bad tokens get 401', async () => {
  const http = await import('node:http')
  const { WebSocket } = await import('ws')
  const { ensureToken } = await import('../../config.js')
  const { shellStart, shellKill } = await import('./shell.js')
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vws-'))
  const rec = { id: 's1', cwd: wt }
  const flags = { halted: false, off: false }
  const ctx = {
    cfg: { dataRoot }, audit: { log() {} }, settings: { get: () => ({ halted: flags.halted }), pluginSetting: () => false }, // sharing is off by default: a paired phone stays out
    store: () => ({ get: () => rec, list: () => [rec] }),
    plugins: { isOff: () => flags.off, list: () => [{ id: 'd', principal: (_c: unknown, t: string) => (t === 'dev' ? { kind: 'device', deviceId: 'p', platform: 'ios' } : undefined) }] },
  } as unknown as Ctx
  const sh = shellStart(ctx, { sessionId: 's1', cwd: wt, exists: () => true })
  const [route] = shellUpgrades(ctx)
  const srv = http.createServer()
  srv.on('upgrade', (req, sock, head) => { const m = req.url!.match(route!.pattern); if (m) route!.handle(req, sock, head, m); else sock.destroy() })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `ws://127.0.0.1:${(srv.address() as { port: number }).port}/api/claude-code/sessions/s1/shells/${sh.id}/ws`
  const open = (tok: string) => new Promise<InstanceType<typeof WebSocket>>((res, rej) => { const ws = new WebSocket(url, [`bearer.${tok}`]); ws.on('open', () => res(ws)); ws.on('error', rej); ws.on('unexpected-response', (_q, r) => rej(new Error(String(r.statusCode)))) })
  await assert.rejects(open('dev'), /403/)
  await assert.rejects(open('nope'), /401/)
  flags.off = true; await assert.rejects(open(ensureToken(dataRoot)), /404/) // Claude Code is off
  flags.off = false; flags.halted = true; await assert.rejects(open(ensureToken(dataRoot)), /409/) // Stop all
  flags.halted = false
  const ws = await open(ensureToken(dataRoot))
  let got = ''
  ws.on('message', (m) => { got += String(m) })
  ws.send(JSON.stringify({ t: 'in', d: 'echo WS-$((20+22))\r' }))
  for (let i = 0; i < 60 && !got.includes('WS-42'); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(got.includes('WS-42'), got.slice(-200))
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)))
  flags.halted = true // Stop all while it is open: the socket is closed and typing is dropped
  assert.equal(await closed, 4403)
  shellKill(ctx, sh); srv.close(); fs.rmSync(dataRoot, { recursive: true, force: true })
})

// ---- editing a file (PUT /file) ----
const edit = (name: string, text: string) => { fs.writeFileSync(path.join(wt, name), text); return readFile(c, name).version! }

test('save: the version token comes with a whole text file and only then', () => {
  assert.match(readFile(c, 'src/a.ts').version ?? '', /^[0-9a-f]{64}$/)
  assert.equal(readFile(c, 'bin.dat').version, undefined, 'binary')
  assert.equal(readFile(c, 'big.txt').version, undefined, 'cut at the preview cap')
  fs.writeFileSync(path.join(wt, 'latin1.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9]))
  assert.equal(readFile(c, 'latin1.txt').version, undefined, 'not clean UTF-8: a save would re-encode it')
})
test('save: writes in place, keeps the mode, and hands back the next version', () => {
  const v = edit('doc.txt', 'one\n')
  fs.chmodSync(path.join(wt, 'doc.txt'), 0o755)
  const ino = fs.statSync(path.join(wt, 'doc.txt')).ino
  const r = writeFile(c, 'doc.txt', 'two \u00e9\nthree\n', v)
  assert.equal(fs.readFileSync(path.join(wt, 'doc.txt'), 'utf8'), 'two \u00e9\nthree\n')
  assert.equal(fs.statSync(path.join(wt, 'doc.txt')).ino, ino)
  assert.equal(fs.statSync(path.join(wt, 'doc.txt')).mode & 0o777, 0o755)
  assert.equal(r.version, readFile(c, 'doc.txt').version)
  assert.equal(writeFile(c, 'doc.txt', 'x', r.version).size, 1, 'shorter text cuts the rest')
  assert.equal(fs.readFileSync(path.join(wt, 'doc.txt'), 'utf8'), 'x')
})
test('save: a file that changed on disk since it was opened is refused (409) and left exactly as the other writer left it', () => {
  const v = edit('race.txt', 'mine\n')
  fs.writeFileSync(path.join(wt, 'race.txt'), 'the agent wrote this\n')
  refused(() => writeFile(c, 'race.txt', 'owner edit\n', v), 409)
  assert.equal(fs.readFileSync(path.join(wt, 'race.txt'), 'utf8'), 'the agent wrote this\n')
  refused(() => writeFile(c, 'race.txt', 'x', 'f'.repeat(64)), 409) // a made-up token
})
test('save: nothing outside the worktree, no secrets, no .git, no new files, no binary or oversize', () => {
  const v = '0'.repeat(64)
  refused(() => writeFile(c, 'link-file', 'x', v), 403)
  refused(() => writeFile(c, 'link-dir/secret.txt', 'x', v), 403)
  refused(() => writeFile(c, 'link-git', 'x', v), 403)
  refused(() => writeFile(c, '.env', 'x', v), 403)
  refused(() => writeFile(c, '.git/config', 'x', v), 403)
  refused(() => writeFile(c, '../outside/secret.txt', 'x', v), 400)
  refused(() => writeFile(c, 'src/new-file.ts', 'x', v), 404)
  refused(() => writeFile(c, 'src', 'x', v), 400)
  refused(() => writeFile(c, 'bin.dat', 'x', v), 400)
  refused(() => writeFile(c, 'big.txt', 'x', v), 413)
  refused(() => writeFile(c, 'src/a.ts', 'y'.repeat(MAX_PREVIEW + 1), v), 413)
  refused(() => writeFile(c, 'src/a.ts', 'a\0b', v), 400)
  assert.equal(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8'), 'TOP SECRET')
  assert.equal(fs.readFileSync(path.join(wt, '.env'), 'utf8'), 'KEY=1')
})
test('save: a link inside the worktree edits its target; a folder swapped for a link out between resolve and open is refused', () => {
  const v = edit('target.txt', 'a')
  fs.symlinkSync('target.txt', path.join(wt, 'link-target'))
  writeFile(c, 'link-target', 'b', v)
  assert.equal(fs.readFileSync(path.join(wt, 'target.txt'), 'utf8'), 'b')
  const d = fs.mkdtempSync(path.join(tmp, 'swapw-'))
  fs.mkdirSync(path.join(d, 'sub')); fs.writeFileSync(path.join(d, 'sub', 'f.txt'), 'safe')
  const k = { root: d }
  const ver = readFile(k, 'sub/f.txt').version!
  try {
    seam.beforeOpen = () => { fs.renameSync(path.join(d, 'sub'), path.join(d, 'sub.parked')); fs.symlinkSync(outside, path.join(d, 'sub')); fs.writeFileSync(path.join(outside, 'f.txt'), 'outside') }
    assert.throws(() => writeFile(k, 'sub/f.txt', 'pwn', ver), (e) => e instanceof FileRefused && (e.status === 403 || e.status === 409))
  } finally { seam.beforeOpen = undefined; fs.rmSync(path.join(outside, 'f.txt'), { force: true }) }
  assert.equal(fs.readFileSync(path.join(d, 'sub.parked', 'f.txt'), 'utf8'), 'safe')
})
test('save route: owner only, validated, refused while Tabs is stopped, audited, and the answer carries the new version', async () => {
  const body = (v: string, text = 'saved\n') => ({ path: 'route.txt', text, version: v })
  const v = edit('route.txt', 'start\n')
  const { a, ctx } = app('owner')
  const logs: unknown[][] = []
  ;(ctx as unknown as { audit: unknown }).audit = { log: (...x: unknown[]) => logs.push(x) }
  assert.equal((await call(a, 'PUT', `${B}/file`, { path: 'route.txt' })).status, 400)
  const ok = await call(a, 'PUT', `${B}/file`, body(v))
  assert.equal(ok.status, 200)
  const j = (await ok.json()) as { version: string; size: number }
  assert.equal(fs.readFileSync(path.join(wt, 'route.txt'), 'utf8'), 'saved\n')
  assert.equal(j.version, readFile(c, 'route.txt').version)
  assert.equal(logs.length, 1)
  assert.equal(logs[0]![0], 'code_file_edit')
  assert.equal((await call(a, 'PUT', `${B}/file`, body(v, 'again'))).status, 409, 'the old token no longer matches')
  assert.equal((await call(app('owner', wt, true).a, 'PUT', `${B}/file`, body(j.version))).status, 409, 'halted')
  assert.equal((await call(a, 'PUT', '/api/claude-code/sessions/nope/file', body(j.version))).status, 404)
})

test('a ZIP in the worktree is listed and read an entry at a time, owner only, inside the limits, and nothing is unpacked', async () => {
  const d = fs.mkdtempSync(path.join(tmp, 'zip-'))
  const z = new JSZip(); z.file('a/b.txt', 'hi there'); z.file('huge.txt', 'x'.repeat(2 * 1024 * 1024))
  fs.writeFileSync(path.join(d, 'x.zip'), await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }))
  const { a } = app('owner', d)
  const at = (f: string, q = '') => `${B}/zip/${encodeURIComponent(f)}/inspect${q}`
  const list = (await (await call(a, 'GET', at('x.zip'))).json()) as { entries: { name: string }[] }
  assert.ok(list.entries.some((e) => e.name === 'a/b.txt'))
  assert.equal(((await (await call(a, 'GET', at('x.zip', '?entry=a%2Fb.txt'))).json()) as { entry: { text: string } }).entry.text, 'hi there')
  assert.match(((await (await call(a, 'GET', at('x.zip', '?entry=huge.txt'))).json()) as { entry: { reason: string } }).entry.reason, /1 MB/)
  assert.deepEqual(fs.readdirSync(d), ['x.zip'])
  assert.equal((await call(a, 'GET', at('../outside/x.zip'))).status >= 400, true)
  assert.equal((await call(app('device', d).a, 'GET', at('x.zip'))).status, 403)
})
