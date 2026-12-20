import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { dataRootId } from '@boathouse/protocol/dataroot'
import { CliError, connect, sinceOf } from './client.js'
import { install, uninstall } from './install.js'
import { localChecks, parseVars } from './misc.js'
import { pick } from './project.js'
import { serverLaunch, tailscaleIp } from './serve.js'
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

test('since accepts durations and dates; theme files accept CSS lines or JSON', () => {
  assert.equal(sinceOf('2h', 10_000_000), 10_000_000 - 7_200_000)
  assert.equal(sinceOf('2026-12-01'), Date.parse('2026-12-01'))
  assert.equal(sinceOf('soon'), undefined)
  assert.deepEqual(parseVars(':root { --accent: #336699; --radius: 8px }'), { '--accent': '#336699', '--radius': '8px' })
  assert.deepEqual(parseVars('{"accent":"red","--b":"1"}'), { '--accent': 'red', '--b': '1' })
})

test('the owner token goes only to a server that owns the same data root', async () => {
  const root = tmp()
  writeFileSync(join(root, 'server.json'), JSON.stringify({ token: 't'.repeat(40) }))
  const fake = (id: unknown): typeof fetch => (async () => new Response(JSON.stringify({ ok: true, dataRootId: id }))) as typeof fetch
  assert.equal((await connect({ url: 'http://127.0.0.1:4000', dataRoot: root }, {}, fake(dataRootId(root)))).token.length, 40)
  await assert.rejects(connect({ url: 'http://127.0.0.1:4000', dataRoot: root }, {}, fake('other')), /does not use/)
  await assert.rejects(connect({ url: 'http://example.com', dataRoot: root }, {}), (e: Error) => e instanceof CliError && /TABS_TOKEN/.test(e.message))
  assert.equal((await connect({ url: 'http://example.com', dataRoot: root }, { TABS_TOKEN: 'abc' })).token, 'abc')
  await assert.rejects(connect({ url: 'http://127.0.0.1:4000', dataRoot: tmp() }, {}, fake('x')), /No owner token/)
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
