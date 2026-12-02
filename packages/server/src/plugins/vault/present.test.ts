import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { vaultToolDefs } from './tools.js'

const o = { agent: {} as Agent }

test('vault_http: secret names against a host, never values', async () => {
  const t = vaultToolDefs.find((x) => x.name === 'vault_http')!
  const p = await t.present!({} as Ctx, { url: 'https://api.x.com/v1', method: 'POST', headers: { Authorization: 'Bearer {{vault:gh_token}}', 'X-Key': 'literal-secret-value' }, body: '{"k":"{{vault:other}}"}' }, o)
  const text = JSON.stringify(p)
  assert.ok(p.items!.some((i) => i.icon === 'key' && i.primary === 'gh_token' && /api\.x\.com/.test(i.secondary!)))
  assert.ok(p.items!.some((i) => i.primary === 'other'))
  assert.ok(p.items!.some((i) => i.icon === 'globe' && i.primary === 'api.x.com'))
  assert.ok(p.fields!.some((f) => f.label === 'Method' && f.value === 'POST'))
  assert.ok(!text.includes('literal-secret-value'))
})
