import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { randomUUID } from 'node:crypto'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { startFakeOpenAI, writeFakeConfig } from '/Users/natejly/Desktop/personal-agent/wt-opencode/packages/server/src/plugins/opencode/fakeopenai.ts'
import { startServer } from '/Users/natejly/Desktop/personal-agent/wt-opencode/packages/server/src/plugins/opencode/cli.ts'
import { ocApi } from '/Users/natejly/Desktop/personal-agent/wt-opencode/packages/server/src/plugins/opencode/api.ts'

const H = fs.mkdtempSync('/private/tmp/claude-501/oc/e.')
process.env.BOATHOUSE_OPENCODE_HOME = H
process.env.BOATHOUSE_OPENCODE_BIN = '/opt/homebrew/bin/opencode'
const fake = await startFakeOpenAI()
writeFakeConfig(H, fake.url)
const token = 'tok123'
const srv = new Server({ name: 'boathouse', version: '1' }, { capabilities: { tools: {} } })
const calls: any[] = []
srv.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: [{ name: 'memory_save', description: 'save a note', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }, { name: 'web_search', description: 'search', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }] }))
srv.setRequestHandler(CallToolRequestSchema, async (req, extra) => { calls.push({ p: req.params, extra: Object.keys(extra), meta: (req.params as any)._meta, rid: (extra as any).requestId }); console.log('MCP CALL', JSON.stringify(req.params)); return { content: [{ type: 'text', text: 'saved ok' }] } })
const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => randomUUID() })
await srv.connect(transport)
const web = http.createServer((req, res) => { console.log('HTTP', req.method, req.url, req.headers.authorization?.slice(0, 12), req.headers.host); if (req.headers.authorization !== 'Bearer ' + token) return void res.writeHead(401).end(); transport.handleRequest(req, res) })
await new Promise<void>((r) => web.listen(0, '127.0.0.1', r))
const port = (web.address() as any).port
const cfgFile = path.join(H, 'bh.json')
fs.writeFileSync(cfgFile, JSON.stringify({
  default_agent: 'bh',
  agents: { bh: { mode: 'primary', system: 'You are BOATHOUSE-TEST-SYSTEM-PROMPT.', model: 'fake/fake-1' } },
  mcp: { servers: { boathouse: { type: 'remote', url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: 'Bearer ' + token }, codemode: process.env.CM === '1', timeout: { execution: 21600000 } } } },
}))
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-cwd-'))
const s = await startServer('/opt/homebrew/bin/opencode', cwd, { ...process.env, OPENCODE_CONFIG: cfgFile }, { onStderr: (d) => console.log('ERR', d.slice(0, 200)) })
const api = ocApi(s.url, s.password)
const ac = new AbortController()
void (async () => { for await (const ev of api.events(ac.signal)) { if (/permission|tool|mcp/.test(ev.type)) console.log('EV', ev.type, JSON.stringify(ev.data).slice(0, 400)) } })()
for (let i=0;i<8;i++){ console.log('T'+i, JSON.stringify(await api.get('/api/mcp', cwd)).slice(0,500)); await new Promise((r) => setTimeout(r, 700)) }
console.log('mcp', JSON.stringify(await api.get('/api/mcp', cwd)), JSON.stringify(await api.get('/api/mcp').catch((e:any)=>e.message)), JSON.stringify(await api.get('/api/location', cwd).catch((e:any)=>e.message)).slice(0,300))
console.log('agents', JSON.stringify((await api.get<any[]>('/api/agent', cwd)).map((a: any) => [a.id, a.mode, a.system?.slice(0, 40), a.permissions?.length])))
const sess = await api.post<any>('/api/session', { title: 't', agent: 'bh', location: { directory: cwd }, model: { providerID: 'fake', id: 'fake-1' }, permissions: JSON.parse(process.env.PERMS ?? '[]') })
console.log('session', sess.id, sess.agent)
await api.post(`/api/session/${sess.id}/prompt`, { text: 'CALLS: memory_save|{"text":"hi"};web_search|{"q":"x"}' })
await new Promise((r) => setTimeout(r, 7000))
fs.writeFileSync('/private/tmp/claude-501/oc/req-'+(process.env.TAG??'x')+'.json', JSON.stringify(fake.requests, null, 1)); console.log('REQ tools', JSON.stringify(fake.requests.map((r) => ({ tools: r.tools?.map((t) => t.function.name), sys: JSON.stringify(r.messages[0]).slice(0, 3000), n: r.messages.length }))))
ac.abort(); s.kill(); await fake.close(); web.close(); process.exit(0)
