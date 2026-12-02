import assert from 'node:assert/strict'
import { test } from 'node:test'
import { upgradeListener } from './upgrade.js'
import { FakeClaude, makeCtx } from './testutil.js'
import type { PluginManifest } from './plugins/types.js'

const sock = () => { const s = { destroyed: false, destroy() { s.destroyed = true } }; return s }
const plugin = (hit: string[]): PluginManifest => ({
  id: 'up', name: 'Up', icon: 'x', version: '1', description: '', tools: [], hot: [], outbound: [], defaultEnabled: false,
  upgrades: () => [{ pattern: /^\/api\/x\/([^/]+)\/ws$/, handle: (_r, _s, _h, m) => { hit.push(m[1]!) } }],
})

test('upgrade: a registered pattern receives the request; an unmatched path destroys the socket; the query is ignored', () => {
  const hit: string[] = []
  const { ctx, cleanup } = makeCtx(new FakeClaude([]), undefined, [plugin(hit)])
  try {
    const on = upgradeListener(ctx)
    const a = sock(); on({ url: '/api/x/bot1/ws?token=zzz' } as never, a as never, Buffer.alloc(0))
    assert.deepEqual(hit, ['bot1']); assert.equal(a.destroyed, false)
    const b = sock(); on({ url: '/api/other' } as never, b as never, Buffer.alloc(0))
    assert.equal(b.destroyed, true); assert.deepEqual(hit, ['bot1'])
  } finally { cleanup() }
})
