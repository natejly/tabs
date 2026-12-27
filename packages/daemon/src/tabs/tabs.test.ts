import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { DATA_DIR, dataRootId, FOLDER_FILE, resolveDataRoot } from '@boathouse/protocol/dataroot'
import { CliError, connect, sinceOf } from './client.js'
import { install, uninstall } from './install.js'
import { localChecks } from './misc.js'
import { pick } from './project.js'
import { appCommand, pair, serverEnv, serverLaunch, tailscaleIp } from './serve.js'
import { splitGlobal } from './main.js'
import { mcpUrl } from './mcp.js'
import { answerJson, thread } from './thread.js'
import { logLine, runLine, waitText, workflow } from './workflow.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'tabs-cli-'))

test('global flags can sit anywhere and need their value', () => {
  assert.deepEqual(splitGlobal(['thread', '--json', 'list', '--url', 'http://x:1']), { g: { json: true, url: 'http://x:1' }, rest: ['thread', 'list'] })
  assert.deepEqual(splitGlobal(['--data-root']), { error: '--data-root needs a value.' })
})

test('a question is answered by option label, id or free text, one line per question', () => {
  const qs = [{ id: 'q1', question: 'Which db?', options: [{ id: 'pg', label: 'Postgres' }, { id: 'lite', label: 'SQLite' }], multi: false }]
  assert.equal(answerJson(qs, 'postgres'), '{"q1":{"options":["pg"]}}')
  assert.equal(answerJson(qs, 'Use Mongo'), '{"q1":{"other":"Use Mongo"}}')
  const two = [...qs, { id: 'q2', question: 'Tabs or spaces?', options: [], multi: false }]
  assert.deepEqual(JSON.parse(answerJson(two, 'sqlite\nspaces')), { q1: { options: ['lite'] }, q2: { other: 'spaces' } })
  assert.throws(() => answerJson(two, 'only one line'), /2 questions/)
})

test('a project is found by id, label or folder; ambiguity and misses say what exists', () => {
  const repos = [{ id: 'a', label: 'App', path: '/x/app' }, { id: 'b', label: 'app', path: '/x/other' }, { id: 'c', label: 'Docs', path: '/x/docs' }] as never
  assert.equal(pick(repos, 'c').label, 'Docs')
  assert.equal(pick(repos, '/x/docs').id, 'c')
  assert.throws(() => pick(repos, 'APP'), /matches 2 projects/)
  assert.throws(() => pick(repos, 'nope'), /Known: App, app, Docs/)
})

test('since accepts durations and dates', () => {
  assert.equal(sinceOf('2h', 10_000_000), 10_000_000 - 7_200_000)
  assert.equal(sinceOf('2026-12-01'), Date.parse('2026-12-01'))
  assert.equal(sinceOf('soon'), undefined)
})

test('the command token goes only to a server that proves it holds that token, and the owner token is never read', async () => {
  const root = tmp()
  const tok = 't'.repeat(40)
  writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: tok }))
  writeFileSync(join(root, 'server.json'), JSON.stringify({ token: 'o'.repeat(40) }))
  const asks: string[] = []
  // A real server answers the challenge with HMAC(token, nonce); a squatter on the port can only echo the public data-root id.
  const server = (id: unknown, key: string | null, port = '4000'): typeof fetch => (async (u: unknown, init?: { headers?: Record<string, string> }) => {
    const nonce = new URL(String(u)).searchParams.get('proof') ?? ''
    asks.push(JSON.stringify(init?.headers ?? {}))
    return new Response(JSON.stringify({ ok: true, dataRootId: id, ...(key ? { proof: createHmac('sha256', key).update(`tabs-health:${port}:${nonce}`).digest('hex') } : {}) }))
  }) as typeof fetch
  const c = await connect({ url: 'http://127.0.0.1:4000', dataRoot: root }, {}, server(dataRootId(root), tok))
  assert.equal(c.token, tok)
  await assert.rejects(connect({ url: 'http://127.0.0.1:4000', dataRoot: root }, {}, server(dataRootId(root), null)), /did not prove/) // echoes the public id only
  await assert.rejects(connect({ url: 'http://127.0.0.1:4000', dataRoot: root }, {}, server(dataRootId(root), 'x'.repeat(40))), /did not prove/) // wrong key
  await assert.rejects(connect({ url: 'http://127.0.0.1:4000', dataRoot: root }, {}, server('other', tok)), /did not prove/) // right key, wrong root
  // A relay: a squatter on port 5000 forwards the challenge to the real server (port 4000), which answers with its own port bound in. The client dialed 5000, so the relayed proof fails.
  const relay = server(dataRootId(root), tok, '4000')
  await assert.rejects(connect({ url: 'http://127.0.0.1:5000', dataRoot: root }, {}, relay), /did not prove/)
  assert.equal((await connect({ url: 'http://127.0.0.1:5000', dataRoot: root }, {}, server(dataRootId(root), tok, '5000'))).token, tok) // the real server on 5000 is fine
  assert.ok(asks.every((h) => !/authorization/i.test(h)), 'the challenge carries no token')
  await assert.rejects(connect({ url: 'http://example.com', dataRoot: root }, {}), (e: Error) => e instanceof CliError && /TABS_TOKEN/.test(e.message))
  assert.equal((await connect({ url: 'http://example.com', dataRoot: root }, { TABS_TOKEN: 'abc' })).token, 'abc')
  await assert.rejects(connect({ url: 'http://127.0.0.1:4000', dataRoot: tmp() }, {}, server('x', null)), /No command token/)
  const only = tmp() // a data root that has only the owner token file: the command does not fall back to it
  writeFileSync(join(only, 'server.json'), JSON.stringify({ token: 'o'.repeat(40) }))
  await assert.rejects(connect({ url: 'http://127.0.0.1:4000', dataRoot: only }, {}, server(dataRootId(only), 'o'.repeat(40))), /No command token/)
})

test('install writes a launcher, refuses a foreign file, and uninstall leaves other files alone', () => {
  const home = tmp()
  assert.equal(install([], {}, '/app/tabs.mjs', home), 0)
  assert.match(readFileSync(join(home, '.local/bin/tabs'), 'utf8'), /tabs-cli-shim[\s\S]*tabs\.mjs/)
  assert.equal(uninstall(home), 0)
  mkdirSync(join(home, '.local/bin'), { recursive: true }); writeFileSync(join(home, '.local/bin/tabs'), '#!/bin/sh\necho mine\n')
  assert.throws(() => install([], {}, '/app/tabs.mjs', home), /not Tabs's/)
})

test('doctor local checks flag an old Node and a world-readable token; the server launcher is found from a checkout', () => {
  const root = tmp()
  writeFileSync(join(root, 'server.json'), '{}', { mode: 0o644 })
  const c = localChecks(root, '20.1.0')
  assert.equal(c.find((x) => x.name === 'Node')!.ok, false)
  if (process.platform !== 'win32') assert.equal(c.find((x) => x.name === 'Owner token file')!.ok, false)
  assert.ok(serverLaunch(new URL('./main.ts', import.meta.url).pathname)?.args.includes('src/main.ts'))
})

test('a server started with a restored backup in use is given the home folder\'s name, so it still follows a later switch', () => {
  const home = mkdtempSync(join(tmpdir(), 'tabs-serve-')), own = join(home, DATA_DIR), used = join(home, 'Tabs Restore')
  for (const d of [own, used]) { mkdirSync(d); writeFileSync(join(d, 'server.db'), 'x') }
  const choose = (c: object) => writeFileSync(join(home, FOLDER_FILE), JSON.stringify(c))
  choose({ root: used, before: [own] })
  assert.equal(resolveDataRoot({}, home), used)
  const env = serverEnv({ env: { BOATHOUSE_RESOURCES: '/r' } }, 4100, used, home)
  assert.deepEqual([env.BOATHOUSE_DATA_ROOT, env.PORT, env.BOATHOUSE_RESOURCES], [own, '4100', '/r'])
  assert.equal(resolveDataRoot(env, home), used, 'it opens the one in use')
  choose({ before: [used] }) // the owner went back
  assert.equal(resolveDataRoot(env, home), own)
  assert.equal(serverEnv({ env: {} }, 4100, join(home, 'mine'), home).BOATHOUSE_DATA_ROOT, join(home, 'mine'), 'one the owner set is passed on as it is')
})

test('tailscale ip: a missing binary and a non-tailnet answer give instructions', () => {
  assert.throws(() => tailscaleIp(() => { throw Object.assign(new Error('x'), { code: 'ENOENT' }) }), /not installed/)
  assert.throws(() => tailscaleIp(() => '192.168.1.5\n'), /no 100/)
  assert.equal(tailscaleIp(() => '100.99.2.50\n'), '100.99.2.50')
})

test('tabs pair approve and deny need the owner token; the command token is not enough', async () => {
  const saved = process.env.TABS_TOKEN
  delete process.env.TABS_TOKEN
  try { await assert.rejects(pair(['approve', '123'], {} as never, async () => { throw new Error('no connection should be made') }), (e: Error) => e instanceof CliError && /owner token/.test(e.message)) }
  finally { if (saved !== undefined) process.env.TABS_TOKEN = saved }
})

/** The workflow commands against a stand-in server: they send the owner token like every other tabs command, use the same routes the app uses, and read commands only read. */
test('tabs workflow list, show, answer, cancel and logs call the /api/workflows routes with the owner token', async () => {
  const { createServer } = await import('node:http')
  const seen: { method: string; url: string; auth: string | undefined; body: string }[] = []
  const run = { id: 'abcdef1234567890abcdef12', workflow: 'ship', version: '2', status: 'waiting', title: 'Ship it', tags: [], startedAt: 1_700_000_000_000, updatedAt: 1, waiting: { kind: 'ask', name: 'ok?', text: 'Merge now?', options: ['yes', 'no'] } }
  const srv = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c as Buffer))
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization, body: Buffer.concat(chunks).toString() })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(req.url?.startsWith('/api/workflows/runs/') && req.method === 'GET' ? { ...run, journal: [{ id: 'j1', runId: run.id, name: 'ok?', kind: 'ask', state: 'ok', value: 'yes', at: 1_700_000_001_000, data: { reason: 'green' } }] } : req.url?.startsWith('/api/workflows/runs') && req.method === 'GET' ? [run] : run))
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(srv.address() as import('node:net').AddressInfo).port}`
  const conn = async () => ({ url, token: 'owner-token', dataRoot: '/x' })
  try {
    assert.equal(await workflow(['list'], {}, conn), 0)
    assert.equal(await workflow(['show', 'abcdef12'], {}, conn), 2) // waiting on a question: exit 2, like thread --wait
    assert.equal(await workflow(['answer', 'abcdef12', 'yes', '--reason', 'green'], {}, conn), 0)
    assert.equal(await workflow(['cancel', 'abcdef12'], {}, conn), 0)
    assert.equal(await workflow(['logs', 'abcdef12'], {}, conn), 0)
  } finally { srv.close() }
  assert.ok(seen.every((r) => r.auth === 'Bearer owner-token'))
  const post = seen.find((r) => r.url.endsWith('/answer'))!
  assert.equal(post.url, `/api/workflows/runs/${run.id}/answer`)
  assert.deepEqual(JSON.parse(post.body), { name: 'ok?', choice: 'yes', reason: 'green' })
  assert.ok(seen.some((r) => r.method === 'POST' && r.url === `/api/workflows/runs/${run.id}/cancel`))
  assert.ok(seen.filter((r) => r.method === 'GET').length >= 4)
  await assert.rejects(workflow(['answer', 'abcdef12'], {}, conn), (e: Error) => e instanceof CliError && /Give the answer/.test(e.message))
})

test('a run line says what it waits on, and a journal line carries the answer reason', () => {
  assert.match(waitText({ status: 'waiting', waiting: { kind: 'ask', name: 'a', text: 'Go?', options: ['y', 'n'] } }), /asks: Go\? \[y \| n\]/)
  assert.match(waitText({ status: 'failed', error: 'boom' }), /boom/)
  assert.match(runLine({ id: 'abcdef1234', workflow: 'w', version: '1', status: 'done', tags: [], startedAt: 1, updatedAt: 1 }), /^abcdef12  done/)
  assert.match(logLine({ id: 'x', runId: 'r', name: 'n', kind: 'ask', state: 'ok', value: 'yes', at: 1, data: { reason: 'why' } }), /\(reason: why\)/)
})

test('how a terminal reaches the desktop app: the installed app on Linux, nothing without a screen', () => {
  const x = { DISPLAY: ':0' }
  assert.deepEqual(appCommand('boathouse://code/a/b', 'linux', x, '/h', () => true), { cmd: '/h/.local/opt/Tabs/tabs', args: ['boathouse://code/a/b'] })
  assert.deepEqual(appCommand(undefined, 'linux', { ...x, TABS_APP: '/opt/t/tabs' }, '/h', () => true), { cmd: '/opt/t/tabs', args: [] })
  assert.equal(appCommand(undefined, 'linux', x, '/h', () => false), undefined)
  assert.deepEqual(appCommand('boathouse://x', 'linux', x, '/h', () => false), { cmd: 'xdg-open', args: ['boathouse://x'] })
  assert.equal(appCommand('boathouse://x', 'linux', {}, '/h', () => true), undefined)
  assert.deepEqual(appCommand(undefined, 'darwin', {}, '/h'), { cmd: 'open', args: ['-a', 'Tabs'] })
  assert.deepEqual(appCommand('boathouse://x', 'darwin', {}, '/h'), { cmd: 'open', args: ['boathouse://x'] })
})

test('thread settle and send --fresh call their routes in order, and mcp url is the loopback address', async () => {
  const { createServer } = await import('node:http')
  const seen: string[] = []
  const srv = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', () => {
      seen.push(`${req.method} ${req.url} ${body}`.trim())
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(req.method === 'GET' ? { id: 's1', state: 'idle' } : { ok: true }))
    })
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  const conn = async () => ({ url: `http://127.0.0.1:${port}`, token: 't', dataRoot: '' })
  try {
    assert.equal(await thread(['settle', 's1'], {}, conn), 0)
    assert.equal(await thread(['send', 's1', 'again', '--fresh'], {}, conn), 0)
    assert.deepEqual(seen, [
      'POST /api/claude-code/sessions/s1/settle {"on":true}', 'GET /api/claude-code/sessions/s1',
      'POST /api/claude-code/sessions/s1/clear {"keepTitle":true}', 'POST /api/claude-code/sessions/s1/send {"text":"again"}',
    ])
    assert.equal(mcpUrl('http://box.tail.ts.net:8443'), 'http://127.0.0.1:8443/mcp')
  } finally { srv.close() }
})
