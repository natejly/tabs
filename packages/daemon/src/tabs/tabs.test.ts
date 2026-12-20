import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataRootId } from '@boathouse/protocol/dataroot'
import { CliError, connect, sinceOf } from './client.js'
import { install, uninstall } from './install.js'
import { localChecks } from './misc.js'
import { pick } from './project.js'
import { pair, serverLaunch, tailscaleIp } from './serve.js'
import { splitGlobal } from './main.js'
import { answerJson } from './thread.js'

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
