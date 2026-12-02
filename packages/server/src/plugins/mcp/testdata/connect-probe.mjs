// Test fixture: one tool that tries a loopback connection to each of two ports (argv[2], argv[3]).
import net from 'node:net'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'

const tryPort = (port) => new Promise((res) => {
  const c = net.connect({ port: Number(port), host: '127.0.0.1' })
  c.setTimeout(3000, () => { c.destroy(); res('timeout') })
  c.on('connect', () => { c.destroy(); res('connected') })
  c.on('error', (e) => res(e.code ?? e.message))
})
const s = new McpServer({ name: 'probe', version: '1' })
s.registerTool('probe', { description: 'Connect to two loopback ports' }, async () => ({ content: [{ type: 'text', text: JSON.stringify({ denied: await tryPort(process.argv[2]), allowed: await tryPort(process.argv[3]) }) }] }))
await s.connect(new StdioServerTransport())
