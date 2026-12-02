import assert from 'node:assert/strict'
import test from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { startMcpHost } from './mcphost.js'

const connect = async (h: { port: number; token: string }): Promise<Client> => {
  const c = new Client({ name: 't', version: '1' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${h.port}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${h.token}` } } }))
  return c
}
const tools = { list: () => [{ name: 'ping', description: 'p', inputSchema: { type: 'object' as const, properties: {} } }], call: async () => ({ content: [{ type: 'text' as const, text: 'pong' }] }) }

test('a restarted process (a second initialize) gets working tools, and the old connection stops working', async () => {
  const host = await startMcpHost(tools)
  const a = await connect(host)
  try {
    assert.equal((await a.listTools()).tools[0]!.name, 'ping')
    const b = await connect(host) // the engine process crashed and was started again
    try {
      assert.equal((await b.listTools()).tools[0]!.name, 'ping')
      assert.equal((await b.callTool({ name: 'ping' }) as { content: { text: string }[] }).content[0]!.text, 'pong')
      await assert.rejects(a.listTools(), 'the old process\'s session id is no longer served')
    } finally { await b.close().catch(() => {}) }
  } finally { await a.close().catch(() => {}); host.close() }
})
