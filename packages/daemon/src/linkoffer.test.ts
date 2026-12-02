import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { ResponseFrame } from '@boathouse/protocol'
import { createExecutor } from './executor.js'
import { makeLinkOffer } from './linkoffer.js'

test('link_offer asks this computer\'s own server for a code-scoped owner code and answers with port and addresses, never a token', async () => {
  const root = mkdtempSync(join(tmpdir(), 'lo-'))
  writeFileSync(join(root, 'server.json'), JSON.stringify({ token: 'owner-secret' }))
  let seen: { url: string; auth: string; body: unknown } | undefined
  const f = (async (url: string, init: RequestInit) => { seen = { url, auth: String((init.headers as Record<string, string>).authorization), body: JSON.parse(String(init.body)) }; return new Response(JSON.stringify({ code: 'ABCD-1234' })) }) as unknown as typeof fetch
  const frames: ResponseFrame[] = []
  const ex = createExecutor({ getSettings: () => ({ localToolPermission: 'always', localRoot: root }), send: (x) => frames.push(x), linkOffer: makeLinkOffer(root, 'http://localhost:4321', f, () => ({ eth0: [{ address: '100.64.1.2', family: 'IPv4', internal: false } as never] })) })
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
