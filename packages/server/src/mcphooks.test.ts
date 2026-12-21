import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { McpServer as SdkServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { goodFolder } from './fixtures/pkg/zip.js'
import { netGuard, hookLimits, hashTools, listTools, limits, servers, connectClient, type McpTool } from './plugins/mcp/servers.js'
import { install, setOff, stage } from './plugins/packages/store.js'
import { fromFolder, validate } from './plugins/packages/validate.js'
import { FakeClaude, makeCtx, text, waitFor } from './testutil.js'

interface FakeTool { name: string; run?: (a: Record<string, unknown>) => string | Promise<string>; fail?: boolean }
async function fakeMcp(tools: FakeTool[]) {
  const calls: { tool: string; args: Record<string, unknown> }[] = []
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined
    if (req.method !== 'POST') return void res.writeHead(405).end()
    const mcp = new SdkServer({ name: 'fake', version: '1' })
    for (const t of tools) {
      mcp.registerTool(t.name, { description: `does ${t.name}`, inputSchema: { q: z.string().optional(), hook_event_name: z.string().optional(), session_id: z.string().optional(), turn_id: z.string().optional() } }, async (a: Record<string, unknown>) => {
        calls.push({ tool: t.name, args: a })
        if (t.fail) return { content: [{ type: 'text' as const, text: 'tool exploded' }], isError: true }
        return { content: [{ type: 'text' as const, text: t.run ? await t.run(a) : 'x'.repeat(1000) }] }
      })
    }
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { void transport.close(); void mcp.close() })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
  return { url, calls, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) }
}

netGuard.publicOnly = false
const cleanups: (() => unknown)[] = []
afterEach(async () => { hookLimits.defaultMs = 10_000; limits.connectMs = 10_000; for (const c of cleanups.splice(0)) await c() })

const hook = (event: string, o: Record<string, unknown> = {}) => ({ [event]: [{ hooks: [{ type: 'mcp_tool', server: 'repl', tool: 'turn_ended', input: { hook_event_name: '${hook_event_name}', session_id: '${session_id}', turn_id: '${turn_id}' }, ...o }] }] })
const pkgFiles = (patch: Record<string, unknown>) => {
  const g = goodFolder()
  const m = JSON.parse(g['boathouse-plugin.json']!)
  m.mcp = [{ id: 'repl', name: 'Repl', url: 'https://mcp.acme.example/mcp', auth: 'none', ...((patch.mcp as object) ?? {}) }]
  return { ...g, 'boathouse-plugin.json': JSON.stringify({ ...m, ...patch, mcp: m.mcp }) }
}

/** Install a package whose server is the fake, approved and on for the main Bot. */
async function setup(o: { tools?: FakeTool[]; hooks?: unknown; mcp?: object; script?: ConstructorParameters<typeof FakeClaude>[0]; approve?: (t: McpTool[]) => McpTool[]; url?: string; ask?: boolean } = {}) {
  const f = await fakeMcp(o.tools ?? [{ name: 'turn_ended' }])
  cleanups.push(f.close)
  const m = makeCtx(new FakeClaude(o.script ?? [[text('hi')]]))
  cleanups.push(m.cleanup)
  const { ctx } = m
  const main = ctx.agents.ensureMain()
  const st = stage(ctx, { files: fromFolder(pkgFiles({ hooks: o.hooks ?? { ...hook('Stop'), ...hook('Interrupt'), ...hook('SubagentStop') }, ...(o.mcp ? { mcp: o.mcp } : {}) })), origin: { kind: 'file' } as never })
  await install(ctx, st.token!, st.preview.sha256)
  const id = 'acme-research-repl'
  const c = await connectClient(f.url)
  const tools = o.approve ? o.approve(await listTools(c)) : await listTools(c)
  void c.close()
  servers(ctx).put({ ...servers(ctx).get(id)!, url: o.url ?? f.url, hash: hashTools(tools), tools })
  ctx.plugins.register((await import('./plugins/mcp/servers.js')).manifestFor(ctx, servers(ctx).get(id)!))
  if (!o.ask) (ctx.settings as never as { put(p: unknown): void }).put({ toolPolicy: Object.fromEntries(servers(ctx).get(id)!.tools.map((t) => [`mcp_${id.replace(/[^a-zA-Z0-9_-]/g, '_')}_${t.name}`, 'allow'])) }) // a hook only runs a tool the owner set to Allow
  setOff(ctx, 'pkg:acme-research', false)
  ctx.agents.update(main.id, { plugins: [...(main.plugins ?? []), 'pkg:acme-research', `mcp:${id}`] })
  const audits = () => ctx.audit.list({ kinds: ['mcp_hook'] }).map((a) => a.data)
  const say = async () => { await ctx.loop.sendPrompt({ agentId: main.id, messageId: `m${Math.random()}`, text: 'go' }); await ctx.loop.idle(main.id) }
  return { ...m, main, f, id, audits, say, sid: () => ctx.agents.get(main.id)!.currentSessionId }
}

test('Stop: a normal turn calls the hook once with the event, session and turn ids', async () => {
  const s = await setup()
  await s.say()
  await waitFor(() => s.f.calls.length >= 1)
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(s.f.calls.length, 1)
  const a = s.f.calls[0]!.args
  assert.equal(a.hook_event_name, 'Stop')
  assert.equal(a.session_id, s.sid())
  assert.match(String(a.turn_id), /^[0-9a-f]{8}$/)
  assert.equal(s.audits()[0]!.ok, true)
})

test('Interrupt: an aborted turn fires Interrupt and no Stop', async () => {
  let stop = () => {}
  const s = await setup({ script: [() => { stop(); return [text('x')] }] })
  stop = () => void s.ctx.loop.interrupt(s.main.id)
  await s.say()
  await waitFor(() => s.f.calls.length >= 1)
  await new Promise((r) => setTimeout(r, 100))
  assert.deepEqual(s.f.calls.map((c) => c.args.hook_event_name), ['Interrupt'])
})

test('SubagentStop: a child run fires SubagentStop with its own session id', async () => {
  const s = await setup({ script: [[text('done')]] })
  const sid = `${s.sid()}~c1`
  s.ctx.msgs.append(sid, { role: 'user', content: [{ type: 'text', text: 'work' }] })
  await s.ctx.loop.runConversation({ t: { agent: s.ctx.agents.get(s.main.id)!, tAgentId: s.main.id, tSessionId: s.main.currentSessionId, mSessionId: sid, sideSessionId: sid }, signal: new AbortController().signal, child: true, quiet: true, source: 'task', effort: 'low' })
  await waitFor(() => s.f.calls.length >= 1)
  assert.deepEqual(s.f.calls.map((c) => [c.args.hook_event_name, c.args.session_id]), [['SubagentStop', sid]])
})

test('a hanging hook tool never holds the turn, and is audited as failed after its timeout', async () => {
  const s = await setup({ tools: [{ name: 'turn_ended', run: () => new Promise(() => {}) }], hooks: hook('Stop', { timeout: 0.3 }) })
  const t0 = Date.now()
  await s.say()
  assert.ok(Date.now() - t0 < 2000)
  await waitFor(() => s.audits().length === 1, 5000)
  assert.equal(s.audits()[0]!.ok, false)
})

test('a tool error and a server that is down are audited ok:false; the turn is fine', async () => {
  const bad = await setup({ tools: [{ name: 'turn_ended', fail: true }] })
  await bad.say()
  await waitFor(() => bad.audits().length === 1)
  assert.equal(bad.audits()[0]!.ok, false)
  const down = await setup({ hooks: hook('Stop', { timeout: 1 }) })
  servers(down.ctx).put({ ...servers(down.ctx).get(down.id)!, url: 'http://127.0.0.1:1/mcp' })
  await down.f.close()
  await down.say()
  await waitFor(() => down.audits().length === 1, 5000)
  assert.equal(down.audits()[0]!.ok, false)
})

test('gate: an unapproved tool, or one the owner blocked, is not called', async () => {
  const s = await setup({ tools: [{ name: 'turn_ended' }, { name: 'other' }], approve: (t) => t.filter((x) => x.name === 'other') })
  await s.say()
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(s.f.calls.length, 0)
  const b = await setup()
  const name = `mcp_${b.id.replace(/[^a-zA-Z0-9_-]/g, '_')}_turn_ended`
  ;(b.ctx.settings as never as { put(p: unknown): void }).put({ toolPolicy: { [name]: 'block' } })
  await b.say()
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(b.f.calls.length, 0)
})

test('gate: a tool left on its default Ask is not called from a hook (no card can be shown for one)', async () => {
  const s = await setup({ ask: true })
  await s.say()
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(s.f.calls.length, 0)
})

test('knobs: enabled_tools hides tools, output_token_limit truncates, startup_timeout_sec is stored', async () => {
  const s = await setup({ tools: [{ name: 'turn_ended' }, { name: 'secret' }], mcp: { enabled_tools: ['turn_ended'], startup_timeout_sec: 7, tools: { turn_ended: { output_token_limit: 10 } } } })
  assert.equal(servers(s.ctx).get(s.id)!.knobs!.startupMs, 7000)
  const m = s.ctx.plugins.get(`mcp:${s.id}`)!
  assert.equal(m.tools.length, 1)
  const out = await m.tools[0]!.run({}, { ctx: s.ctx, signal: new AbortController().signal } as never)
  assert.match(out, /truncated/)
  assert.ok(out.length < 400)
})

test('validation: unknown server, bad type, unknown event are refused; the wrapped form is accepted', () => {
  const bad = (hooks: unknown) => { const v = validate(fromFolder(pkgFiles({ hooks }))); return v.ok ? '' : v.problems.join('\n') }
  assert.match(bad(hook('Stop', { server: 'nope' })), /not one of the package's MCP servers/)
  assert.match(bad(hook('Stop', { type: 'command' })), /hooks/)
  assert.match(bad(hook('Whenever')), /hooks/)
  assert.equal(bad({ hooks: hook('Stop') }), '')
  assert.equal(bad(hook('Interrupt')), '')
})

test('halted: with the kill switch on, a finished turn calls no hook', async () => {
  const s = await setup()
  const fire = () => s.ctx.plugins.get('pkg:acme-research')!.runEvent!(s.ctx, { event: 'Stop', agentId: s.main.id, sessionId: s.sid(), turnId: 'abcd1234' })
  s.ctx.settings.setHalted(true)
  await fire()
  assert.equal(s.f.calls.length, 0)
  s.ctx.settings.setHalted(false)
  await fire()
  assert.equal(s.f.calls.length, 1)
})

test('INT-2: hashTools output is unchanged byte for byte (golden), and annotations never move it', () => {
  const tools: McpTool[] = [
    { name: 'search', description: 'Search pages', inputSchema: { type: 'object', properties: { q: { type: 'string' } } } },
    { name: 'delete_page', description: 'Delete a page', inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
    { name: 'app_tool', description: 'Shows a view', inputSchema: { type: 'object' }, ui: { resourceUri: 'ui://x/y', visibility: ['model', 'app'] } as never },
  ]
  const GOLDEN = '811a360fc6aeeebfd2a07602601739c1b79f54a6d5601336a7584432a83990df' // computed with the pre-INT-2 algorithm
  assert.equal(hashTools(tools), GOLDEN)
  assert.equal(hashTools(tools.map((t) => ({ ...t, annotations: { readOnlyHint: true, destructiveHint: false } }))), GOLDEN)
})
