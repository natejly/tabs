import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ResponseFrame } from '@tabs/protocol'
import { dataRootId } from '@tabs/protocol/dataroot'
import { LOCK_NOTE, writeLockNote } from '@tabs/protocol/datalock'
import { createExecutor } from './executor.js'
import { makeLinkOffer, ownServer, ownServerUrls } from './linkoffer.js'

const CLI = 'c'.repeat(40)
/** What the server using `root` with command token `key` says at /health?proof=. */
const health = (url: string, root: string, key = CLI) => { const u = new URL(url); return new Response(JSON.stringify({ ok: true, dataRootId: dataRootId(root), proof: createHmac('sha256', key).update(`tabs-health:${u.port}:${u.searchParams.get('proof')}`).digest('hex') })) }

test('link_offer asks this computer\'s own server for a code-scoped owner code and answers with port and addresses, never a token', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lo-'))
  writeFileSync(join(root, 'server.json'), JSON.stringify({ token: 'owner-secret' }))
  writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: CLI }))
  let seen: { url: string; auth: string; body: unknown } | undefined
  const f = (async (url: string, init: RequestInit) => { if (url.includes('/health')) return health(url, root); seen = { url, auth: String((init.headers as Record<string, string>).authorization), body: JSON.parse(String(init.body)) }; return new Response(JSON.stringify({ code: 'ABCD-1234' })) }) as unknown as typeof fetch
  const frames: ResponseFrame[] = []
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'always', localRoot: root }), send: (x) => frames.push(x), linkOffer: makeLinkOffer(root, ['http://localhost:4321'], f, () => ({ eth0: [{ address: '100.64.1.2', family: 'IPv4', internal: false } as never] })) })
  await ex.handle({ type: 'link_offer', requestId: 'l1', authorizedBy: 'approval' })
  const r = frames.find((x) => x.requestId === 'l1') as Extract<ResponseFrame, { type: 'link' }>
  assert.deepEqual([r.type, r.code, r.port, r.addrs], ['link', 'ABCD-1234', 4321, ['100.64.1.2', '127.0.0.1']])
  assert.deepEqual(seen?.body, { url: 'http://localhost:4321', grant: 'owner', scope: 'code' })
  assert.equal(seen?.auth, 'Bearer owner-secret')
  assert.ok(!JSON.stringify(frames).includes('owner-secret'))
  // not approved by the owner, or no server here: refused
  await ex.handle({ type: 'link_offer', requestId: 'l2', authorizedBy: 'standing-grant' as never })
  assert.equal(frames.find((x) => x.requestId === 'l2')?.type, 'refused')
  const bare: ResponseFrame[] = []
  await createExecutor({ getSettings: () => ({ localToolPermission: 'always', localRoot: root }), send: (x) => bare.push(x) }).handle({ type: 'link_offer', requestId: 'l3', authorizedBy: 'approval' })
  assert.equal(bare[0]?.type, 'refused')
})

test('where this computer\'s own server may be: a loopback address as given, else this computer only, on PORT; first the port it wrote down', () => {
  const root = mkdtempSync(join(tmpdir(), 'lo-'))
  for (const url of ['http://localhost:4321', 'http://127.0.0.1:4321', 'http://[::1]:4321']) assert.deepEqual(ownServerUrls(url, root, {}), [url])
  assert.deepEqual(ownServerUrls('http://100.64.1.2:4321', root, { PORT: '4555' }), ['http://localhost:4321', 'http://localhost:4555']) // its own tailnet number: asked here, also before Tailscale is up
  for (const url of ['https://box.tail.ts.net', 'not a url', '']) assert.deepEqual(ownServerUrls(url, root, { PORT: '4555' }), ['http://localhost:4555'], url)
  assert.deepEqual(ownServerUrls('https://box.tail.ts.net', root, {}), ['http://localhost:4000'])
  writeLockNote(root, 4100)
  assert.deepEqual(ownServerUrls('https://box.tail.ts.net:8443', root, {}), ['http://localhost:4100', 'http://localhost:4000']) // the https name says nothing about the port here
  assert.deepEqual(ownServerUrls('http://localhost:4000', root, { PORT: '3000' }), ['http://localhost:4100', 'http://localhost:4000'])
  assert.deepEqual(ownServerUrls('http://127.0.0.1:4100', root, {}), ['http://127.0.0.1:4100'])
  writeFileSync(join(root, LOCK_NOTE), 'junk')
  assert.deepEqual(ownServerUrls('http://localhost:4321', root, {}), ['http://localhost:4321'])
})

test('the owner token goes only to the server that proves it uses this data root: not to a tunnel, another copy, or one that cannot be checked', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lo-'))
  writeFileSync(join(root, 'server.json'), JSON.stringify({ token: 'owner-secret' }))
  const U = 'http://localhost:4321'
  const sent: string[] = []
  const answering = (answer: (url: string) => Response): typeof fetch => (async (url: string, init?: RequestInit) => { sent.push(JSON.stringify(init?.headers ?? {})); if (!url.includes('/health')) return new Response(JSON.stringify({ code: 'ABCD-1234' })); return answer(url) }) as unknown as typeof fetch
  await assert.rejects(ownServer(root, [U], answering((u) => health(u, root))), /is not the one that uses/) // no cli.json here, and it can prove itself: another computer's
  writeFileSync(join(root, 'cli.json'), JSON.stringify({ token: CLI }))
  await assert.rejects(ownServer(root, [U], answering((u) => health(u, root, 'x'.repeat(40)))), /is not the one that uses/) // the same folder name on another computer, through a tunnel
  await assert.rejects(ownServer(root, [U], answering((u) => health(u, '/elsewhere'))), /is not the one that uses/)
  await assert.rejects(ownServer(root, [U], answering(() => new Response('<html>'))), /is not the one that uses/)
  await assert.rejects(ownServer(root, [U], (async () => { throw new TypeError('fetch failed') }) as unknown as typeof fetch), /no server answers/)
  await assert.rejects(makeLinkOffer(root, [U], answering((u) => health(u, '/elsewhere')))(), /owner token was not sent/)
  assert.ok(!sent.join().includes('owner-secret'))
  assert.equal(await ownServer(root, ['http://localhost:4999', U], answering((u) => (u.includes(':4999') ? health(u, '/elsewhere') : health(u, root)))), U)
})
