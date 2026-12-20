import assert from 'node:assert/strict'
import { test } from 'node:test'
import { uiTools } from './mcpapps.js'

test('uiTools maps a session server\'s ui-linked tools to the CLI tool name, and only those', async () => {
  const q = { mcpServerStatus: async () => [{ name: 'my.srv', status: 'connected', tools: [
    { name: 'chart', _meta: { ui: { resourceUri: 'ui://chart/v1', visibility: ['app'] } } },
    { name: 'plain' },
    { name: 'evil', _meta: { ui: { resourceUri: 'https://x.test/a' } } },
  ] }] }
  const m = await uiTools(q)
  assert.deepEqual([...m.keys()], ['mcp__my_srv__chart'])
  assert.deepEqual(m.get('mcp__my_srv__chart'), { resourceUri: 'ui://chart/v1', visibility: ['app'], server: 'my.srv', tool: 'chart' })
  assert.equal((await uiTools({})).size, 0)
})
