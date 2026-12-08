import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dataRootId } from '../packages/protocol/src/dataroot.js'
import { link, parseArgs } from './mesh-link.js'

const ENV = { BOATHOUSE_DATA_ROOT: '/data/x' }
const TOKEN = 't'.repeat(64)

test('parseArgs: url and code are required, flags parse, junk is refused', () => {
  assert.deepEqual(parseArgs(['--', 'http://100.64.1.2:4000', '12345678', '--reverse', 'http://100.64.1.9:4000', '--port', '4100'], ENV), { url: 'http://100.64.1.2:4000', code: '12345678', reverse: 'http://100.64.1.9:4000', port: 4100, dataRoot: '/data/x' })
  for (const bad of [[], ['u'], ['u', 'c', 'x'], ['u', 'c', '--bogus'], ['u', 'c', '--port', 'x'], ['u', 'c', '--reverse']]) assert.ok('error' in (parseArgs(bad, ENV) as object), bad.join(' '))
})

test('link: loopback only, owner token sent, name printed; a wrong data root or a refusal sends nothing / says why', async () => {
  const calls: { url: string; auth?: string; body?: unknown }[] = []
  const f = (root: string, status = 200) => (async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/health')) return new Response(JSON.stringify({ dataRootId: dataRootId(root) }))
    calls.push({ url, auth: (init.headers as Record<string, string>).authorization, body: JSON.parse(init.body as string) })
    return new Response(JSON.stringify(status === 200 ? { name: 'sliger' } : { error: 'That code is not a server-link code.' }), { status })
  }) as unknown as typeof fetch
  const o = parseArgs(['http://100.64.1.2:4000', '12345678', '--reverse', 'http://100.64.1.9:4000'], ENV) as Exclude<ReturnType<typeof parseArgs>, { error: string }>
  assert.equal(await link(o, { fetch: f('/data/x'), readToken: () => TOKEN }), 'sliger')
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:4000/api/mesh/peers', auth: `Bearer ${TOKEN}`, body: { url: 'http://100.64.1.2:4000', code: '12345678', reverseUrl: 'http://100.64.1.9:4000' } }])
  calls.length = 0
  await assert.rejects(link(o, { fetch: f('/data/other'), readToken: () => TOKEN }), /does not use the data folder/)
  assert.deepEqual(calls, [])
  await assert.rejects(link(o, { fetch: f('/data/x', 400), readToken: () => TOKEN }), (e: Error) => /not a server-link code/.test(e.message) && !e.message.includes(TOKEN))
})
