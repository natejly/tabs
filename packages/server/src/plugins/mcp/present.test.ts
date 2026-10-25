import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { manifestFor } from './servers.js'

test('mcp tool: server, tool and readable input fields; secret keys hidden', async () => {
  const rec = { id: 'mailer', name: 'Mailer', url: 'https://mcp.example.com/x', tools: [{ name: 'send', description: 'd', inputSchema: { type: 'object' } }], hash: 'h' }
  const t = manifestFor({} as Ctx, rec as never).tools[0]
  const p = await t.present!({} as Ctx, { sendTo: 'bob@x.com', api_key: 'sk-123' }, { agent: {} as Agent })
  assert.equal(p.title, 'Run "send" on Mailer?')
  assert.deepEqual(p.fields!.slice(0, 1), [{ label: 'Server', value: 'Mailer' }])
  assert.ok(p.fields!.some((f) => f.label === 'Send to' && f.value === 'bob@x.com'))
  assert.ok(!JSON.stringify(p).includes('sk-123'))
})
