import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { Hono } from 'hono'
import type { Ctx } from '../../ctx.js'
import { shellArgv, shellList } from './shell.js'
import { termRoutes } from './termroutes.js'
import { shellUpgrades, viewRoutes } from './viewroutes.js'
import { FileRefused, listDir, projectScripts, readFile, resolveIn, secretReason } from './worktreefiles.js'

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
test('scripts come from package.json, valid names only; the lockfile picks the manager', () => {
  assert.deepEqual(projectScripts(c), { pm: 'pnpm', scripts: [{ name: 'dev', command: 'vite' }, { name: 'test:unit', command: 'node --test' }] })
})
test('terminal argv: a login shell, never a command string built from input', () => {
  assert.deepEqual(shellArgv(undefined, { SHELL: '/bin/zsh' }), { cmd: '/bin/zsh', args: ['-l'] })
  assert.equal(shellArgv(undefined, { SHELL: 'zsh; rm -rf ~' }).cmd.startsWith('/'), true) // a relative or odd $SHELL is ignored
  const s = shellArgv({ pm: 'pnpm', name: 'dev; touch /tmp/pwned' }, { SHELL: '/bin/zsh' })
  assert.deepEqual(s.args, ['-l', '-c', 'exec "$0" "$@"', 'pnpm', 'run', 'dev; touch /tmp/pwned']) // the name is a positional, the -c text is constant
})

function app(kind: string | undefined) {
  const rec = { id: 's1', agentId: 'a1', cwd: wt, repoId: 'r' }
  const ctx = { cfg: { dataRoot: data }, store: () => ({ get: (id: string) => (id === 's1' ? rec : undefined), list: () => [rec] }), settings: { get: () => ({ halted: false }) } } as unknown as Ctx
  const a = new Hono()
  a.use('*', async (cx, next) => { if (kind) (cx as unknown as { set(k: string, v: unknown): void }).set('principal', { kind }); await next() })
  a.onError((e, cx) => cx.json({ error: e.message }, (e as { status?: 400 }).status ?? 500))
  viewRoutes(a, ctx)
  termRoutes(a, ctx)
  return { a, ctx }
}
const B = '/api/claude-code/sessions/s1'
const call = (a: Hono, method: string, p: string, body?: unknown) => a.request(p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const ROUTES: [string, string, unknown?][] = [['GET', '/scripts'], ['GET', '/files'], ['GET', '/file?path=README.md'], ['GET', '/shells'], ['POST', '/shells', {}], ['DELETE', '/shells/x'], ['GET', '/shells/x/term']]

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
  assert.equal(((await (await call(a, 'GET', `${B}/scripts`)).json()) as { scripts: unknown[] }).scripts.length, 2)
})
test('the owner opens a shell (cwd = worktree) and a script; unknown scripts and bad names are refused; it is not listed to terminals', async () => {
  const { a, ctx } = app('owner')
  assert.equal((await call(a, 'POST', `${B}/shells`, { script: 'rm -rf' })).status, 400)
  assert.equal((await call(a, 'POST', `${B}/shells`, { script: 'nope' })).status, 400)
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
  const { shellGet } = await import('./shell.js')
  const s = shellGet(ctx, 's1', made.id)!
  s.pty!.write('pwd -P\r')
  let out = ''
  for (let i = 0; i < 60 && !out.includes(wt); i++) { await new Promise((r2) => setTimeout(r2, 100)); out = ((await (await call(a, 'GET', `${B}/shells/${made.id}/term`)).json()) as { text: string }).text }
  assert.ok(out.includes(wt), out.slice(-300))
  assert.equal((await call(a, 'DELETE', `${B}/shells/${made.id}`)).status, 200)
  assert.deepEqual(shellList(ctx, 's1', () => true), [])
})
test('a script runs as argv and exits; the per-session cap holds', async () => {
  const { a, ctx } = app('owner')
  const r = await call(a, 'POST', `${B}/shells`, { script: 'dev' })
  assert.equal(r.status, 201)
  const id = ((await r.json()) as { id: string }).id
  const { shellGet } = await import('./shell.js')
  for (let i = 0; i < 80 && shellGet(ctx, 's1', id)?.pty; i++) await new Promise((r2) => setTimeout(r2, 100)) // `pnpm run dev` -> vite not installed: it exits non-zero
  const info = ((await (await call(a, 'GET', `${B}/shells`)).json()) as { id: string; live: boolean }[]).find((x) => x.id === id)!
  assert.equal(info.live, false)
  const ids: string[] = []
  for (let i = 0; i < 4; i++) ids.push(((await (await call(a, 'POST', `${B}/shells`, {})).json()) as { id: string }).id)
  assert.equal((await call(a, 'POST', `${B}/shells`, {})).status, 409)
  for (const x of ids) await call(a, 'DELETE', `${B}/shells/${x}`)
  await call(a, 'DELETE', `${B}/shells/${id}`)
})
test('no tool, hook or other module imports the owner shell registry', () => {
  const dir = path.dirname(new URL(import.meta.url).pathname)
  const root = path.resolve(dir, '..', '..')
  const hits: string[] = []
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.ts$/.test(e.name) && !/\.test\.ts$/.test(e.name) && /from '[./]*(?:[\w./-]*\/)?shell\.js'/.test(fs.readFileSync(f, 'utf8'))) hits.push(path.relative(root, f)) } }
  walk(root)
  assert.deepEqual(hits.sort(), ['plugins/claude-code/viewroutes.ts'])
})

test('owner terminal websocket: a paired device is refused at the upgrade, the owner types and reads, bad tokens get 401', async () => {
  const http = await import('node:http')
  const { WebSocket } = await import('ws')
  const { ensureToken } = await import('../../config.js')
  const { shellStart, shellKill } = await import('./shell.js')
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vws-'))
  const rec = { id: 's1', cwd: wt }
  const ctx = {
    cfg: { dataRoot }, audit: { log() {} }, settings: { get: () => ({ halted: false }) },
    store: () => ({ get: () => rec, list: () => [rec] }),
    plugins: { list: () => [{ id: 'd', principal: (_c: unknown, t: string) => (t === 'dev' ? { kind: 'device', deviceId: 'p', platform: 'ios' } : undefined) }] },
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
  const ws = await open(ensureToken(dataRoot))
  let got = ''
  ws.on('message', (m) => { got += String(m) })
  ws.send(JSON.stringify({ t: 'in', d: 'echo WS-$((20+22))\r' }))
  for (let i = 0; i < 60 && !got.includes('WS-42'); i++) await new Promise((r) => setTimeout(r, 100))
  assert.ok(got.includes('WS-42'), got.slice(-200))
  ws.close(); shellKill(ctx, sh); srv.close(); fs.rmSync(dataRoot, { recursive: true, force: true })
})
