import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Agent } from '@boathouse/protocol'
import type { Ctx } from '../../ctx.js'
import { webFetchTool } from './tools.js'

const o = { agent: {} as Agent }

test('web_fetch: host, path, href only for http(s)', async () => {
  const p = await webFetchTool.present!({} as Ctx, { url: 'https://user:pw@example.com/a/b?q=1' }, o)
  assert.deepEqual(p.items, [{ icon: 'globe', primary: 'example.com', secondary: '/a/b?q=1', href: 'https://user:pw@example.com/a/b?q=1' }])
  const q = await webFetchTool.present!({} as Ctx, { url: 'javascript:alert(1)' }, o)
  assert.equal(q.items![0].href, undefined)
  const r = await webFetchTool.present!({} as Ctx, { url: 'not a url' }, o)
  assert.equal(r.items![0].primary, 'not a url')
})
