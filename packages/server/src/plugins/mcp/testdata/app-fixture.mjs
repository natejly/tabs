// A throwaway MCP server (streamable HTTP, stateless) that serves one ui:// app, for the MCP Apps e2e. usage: node app-fixture.mjs <port>
import http from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

const URI = 'ui://fixture/chart.html'
const MIME = 'text/html;profile=mcp-app'
let refreshes = 0
const HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:12px;font:14px system-ui,sans-serif;background:var(--color-background-secondary,#f3f1ec);color:var(--color-text-primary,#1a1a22)}
button{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--color-border-secondary,#999);background:var(--color-background-primary,#fff);color:inherit}
.bars{display:flex;gap:6px;align-items:flex-end;height:80px;margin:8px 0}.bars i{flex:1;background:var(--color-text-info,#4750c4);border-radius:4px 4px 0 0}
</style></head><body>
<h3 id="title">Fixture chart</h3><div class="bars"><i style="height:30%"></i><i style="height:70%"></i><i style="height:50%"></i><i style="height:90%"></i></div>
<div id="status">starting</div><div id="result"></div><div id="net">net: untested</div><button id="refresh">Refresh data</button>
<script>
let n = 0; const pend = new Map()
const send = (m) => parent.postMessage({ jsonrpc: '2.0', ...m }, '*')
const call = (method, params) => new Promise((res, rej) => { const id = ++n; pend.set(id, { res, rej }); send({ id, method, params }) })
addEventListener('message', (e) => {
  if (e.source !== parent) return
  const m = e.data
  if (m.method === 'ui/notifications/tool-result') document.getElementById('result').textContent = 'result: ' + (m.params.content[0] && m.params.content[0].text)
  else if (m.method === 'ui/notifications/tool-input') document.getElementById('status').textContent = 'input: ' + JSON.stringify(m.params.arguments)
  else if (m.method === 'ui/resource-teardown') send({ id: m.id, result: {} })
  else if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result) }
})
document.getElementById('refresh').onclick = async () => {
  try { const r = await call('tools/call', { name: 'refresh', arguments: {} }); document.getElementById('status').textContent = 'refreshed: ' + r.content[0].text }
  catch (e) { document.getElementById('status').textContent = 'refused: ' + e.message }
}
fetch('https://example.com/').then(() => { document.getElementById('net').textContent = 'net: REACHED' }, () => { document.getElementById('net').textContent = 'net: blocked' })
call('ui/initialize', { protocolVersion: '2026-01-26', appInfo: { name: 'fixture', version: '1' }, appCapabilities: {} }).then(() => {
  send({ method: 'ui/notifications/initialized' })
  send({ method: 'ui/notifications/size-changed', params: { height: 260 } })
})
</script></body></html>`

const server = http.createServer(async (req, res) => {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
  if (req.method !== 'POST') return void res.writeHead(405).end()
  const mcp = new McpServer({ name: 'fixture-app', version: '1' })
  mcp.registerTool('show_chart', { description: 'Show the sales chart', inputSchema: { q: z.string().optional() }, _meta: { ui: { resourceUri: URI } } }, async (a) => ({ content: [{ type: 'text', text: `chart for ${a.q ?? 'all'}` }] }))
  mcp.registerTool('refresh', { description: 'Reload the chart data (the view calls this)', inputSchema: {}, _meta: { ui: { resourceUri: URI, visibility: ['app'] } } }, async () => ({ content: [{ type: 'text', text: `data v${++refreshes}` }] }))
  mcp.registerResource('chart', URI, { mimeType: MIME }, async () => ({ contents: [{ uri: URI, mimeType: MIME, text: HTML }] }))
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => { void transport.close(); void mcp.close() })
  await mcp.connect(transport)
  await transport.handleRequest(req, res, body)
})
server.listen(Number(process.argv[2]), '127.0.0.1')
