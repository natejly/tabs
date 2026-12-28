import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { dataRootId } from '../packages/protocol/src/dataroot.js'
import { link, parseArgs } from './mesh-link.js'

const ROOT = mkdtempSync(join(tmpdir(), 'mesh-link-')), CLI = 'c'.repeat(40)
writeFileSync(join(ROOT, 'cli.json'), JSON.stringify({ token: CLI }))
after(() => rmSync(ROOT, { recursive: true, force: true }))
const ENV = { BOATHOUSE_DATA_ROOT: ROOT }
const TOKEN = 't'.repeat(64)

test('parseArgs: url and code are required, flags parse, junk is refused', () => {
  assert.deepEqual(parseArgs(['--', 'http://100.64.1.2:4000', '12345678', '--reverse', 'http://100.64.1.9:4000', '--port', '4100'], ENV), { url: 'http://100.64.1.2:4000', code: '12345678', reverse: 'http://100.64.1.9:4000', port: 4100, dataRoot: ROOT })
  for (const bad of [[], ['u'], ['u', 'c', 'x'], ['u', 'c', '--bogus'], ['u', 'c', '--port', 'x'], ['u', 'c', '--reverse']]) assert.ok('error' in (parseArgs(bad, ENV) as object), bad.join(' '))
})

test('link: loopback only, owner token sent, name printed; another server on the port or a refusal sends nothing / says why', async () => {
  const calls: { url: string; auth?: string; body?: unknown }[] = []
  const f = (key: string, status = 200) => (async (url: string, init: RequestInit = {}) => {
    const u = new URL(url)
    if (u.pathname === '/health') return new Response(JSON.stringify({ dataRootId: dataRootId(ROOT), proof: createHmac('sha256', key).update(`tabs-health:${u.port}:${u.searchParams.get('proof')}`).digest('hex') }))
    calls.push({ url, auth: (init.headers as Record<string, string>).authorization, body: JSON.parse(init.body as string) })
    return new Response(JSON.stringify(status === 200 ? { name: 'sliger' } : { error: 'That code is not a server-link code.' }), { status })
  }) as unknown as typeof fetch
  const o = parseArgs(['http://100.64.1.2:4000', '12345678', '--reverse', 'http://100.64.1.9:4000'], ENV) as Exclude<ReturnType<typeof parseArgs>, { error: string }>
  assert.equal(await link(o, { fetch: f(CLI), readToken: () => TOKEN }), 'sliger')
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:4000/api/mesh/peers', auth: `Bearer ${TOKEN}`, body: { url: 'http://100.64.1.2:4000', code: '12345678', reverseUrl: 'http://100.64.1.9:4000' } }])
  calls.length = 0
  await assert.rejects(link(o, { fetch: f('x'.repeat(40)), readToken: () => TOKEN }), /is not the one that uses the data folder/) // a computer with the same user name, through a tunnel
  assert.deepEqual(calls, [])
  await assert.rejects(link(o, { fetch: f(CLI, 400), readToken: () => TOKEN }), (e: Error) => /not a server-link code/.test(e.message) && !e.message.includes(TOKEN))
})
