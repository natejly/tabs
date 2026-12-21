import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cleanResult, makeHost, PROTOCOL, styleVariables, type HostContext, type HostOptions } from '../renderer/src/plugins/mcp/host'

const ctx: HostContext = { theme: 'light', styles: { variables: {} }, displayMode: 'inline', availableDisplayModes: ['inline'], containerDimensions: { width: 600, maxHeight: 640 }, platform: 'desktop' }
function mk(over: Partial<HostOptions> = {}) {
  const out: any[] = []
  const log: string[] = []
  let theme: 'light' | 'dark' = 'light'
  const host = makeHost({
    post: (m) => out.push(m), context: () => ({ ...ctx, theme }), sandbox: { permissions: {} }, version: 't',
    callTool: async (p) => (log.push(`call ${p.name}`), { content: [{ type: 'text', text: 'ok' }, { type: 'weird' }] }),
    readResource: async () => ({ contents: [] }), openLink: async (u) => void log.push(`open ${u}`), sendMessage: async (t) => void log.push(`msg ${t}`),
    updateModelContext: async () => void log.push('ctx'), onSize: (s) => log.push(`size ${s.height}`), onClose: () => log.push('close'), ...over,
  })
  const rpc = (id: number, method: string, params: unknown = {}) => host.receive({ jsonrpc: '2.0', id, method, params })
  const init = () => { rpc(1, 'ui/initialize', { protocolVersion: PROTOCOL }); host.receive({ jsonrpc: '2.0', method: 'ui/notifications/initialized' }) }
  const tick = () => new Promise((r) => setTimeout(r, 0))
  return { host, out, log, rpc, init, tick, setTheme: (t: 'light' | 'dark') => { theme = t } }
}

test('initialize answers with the protocol version, capabilities and host context', () => {
  const m = mk(); m.rpc(1, 'ui/initialize', { protocolVersion: PROTOCOL })
  assert.equal(m.out[0].result.protocolVersion, PROTOCOL)
  assert.ok(m.out[0].result.hostCapabilities.serverTools && m.out[0].result.hostContext.platform === 'desktop')
})

test('tool input then result are sent once, only after the view says it is initialized', () => {
  const m = mk(); m.host.setToolCall({ input: { q: 1 }, result: { content: [{ type: 'text', text: 'hi' }] } })
  m.rpc(1, 'ui/initialize'); assert.equal(m.out.length, 1) // nothing before `initialized`
  m.host.receive({ jsonrpc: '2.0', method: 'ui/notifications/initialized' })
  assert.deepEqual(m.out.slice(1).map((x) => x.method), ['ui/notifications/tool-input', 'ui/notifications/tool-result'])
  m.host.receive({ jsonrpc: '2.0', method: 'ui/notifications/initialized' }); m.host.setToolCall({ input: {}, result: {} })
  assert.equal(m.out.length, 3)
})

test('tools/call goes to the handler; result blocks MCP does not define are dropped', async () => {
  const m = mk(); m.init(); m.rpc(2, 'tools/call', { name: 'refresh', arguments: { a: 1 } }); await m.tick()
  assert.deepEqual(m.log, ['call refresh'])
  assert.deepEqual(m.out.at(-1).result, { content: [{ type: 'text', text: 'ok' }] })
  m.rpc(3, 'tools/call', { arguments: {} }); assert.equal(m.out.at(-1).error.code, -32602)
  assert.deepEqual(cleanResult({ content: [{ type: 'image', data: 'x' }], isError: true }), { content: [], isError: true })
})

test('a handler refusal comes back as an error response', async () => {
  const m = mk({ callTool: async () => { throw new Error('Denied by the owner') } }); m.init(); m.rpc(2, 'tools/call', { name: 'x' }); await m.tick()
  assert.equal(m.out.at(-1).error.message, 'Denied by the owner')
})

test('open-link takes http and https only', async () => {
  const m = mk(); m.init()
  m.rpc(2, 'ui/open-link', { url: 'https://example.com/a' }); await m.tick()
  for (const [i, u] of ['javascript:alert(1)', 'file:///etc/passwd', 'boathouse://x', 'nope'].entries()) { m.rpc(10 + i, 'ui/open-link', { url: u }); assert.equal(m.out.at(-1).error.code, -32602) }
  for (const [i, u] of ['https://user:pw@example.com/', 'https://example.com/' + 'a'.repeat(2100), 'HTTP\u0000://x', 7, undefined, ' javascript:alert(1)'].entries()) { m.rpc(30 + i, 'ui/open-link', { url: u }); assert.equal(m.out.at(-1).error.code, -32602, String(u).slice(0, 30)) }
  assert.deepEqual(m.log, ['open https://example.com/a'])
})

test('ui/message needs user-role text; display mode stays inline; unknown methods are -32601; size changes reach the card', async () => {
  const m = mk(); m.init()
  m.rpc(2, 'ui/message', { role: 'assistant', content: [{ type: 'text', text: 'x' }] }); assert.equal(m.out.at(-1).error.code, -32602)
  m.rpc(3, 'ui/message', { role: 'user', content: [{ type: 'image', data: 'x' }] }); assert.equal(m.out.at(-1).error.code, -32602)
  m.rpc(4, 'ui/message', { role: 'user', content: [{ type: 'text', text: 'hello' }] }); await m.tick()
  assert.deepEqual(m.log, ['msg hello'])
  m.rpc(5, 'ui/request-display-mode', { mode: 'fullscreen' }); assert.deepEqual(m.out.at(-1).result, { mode: 'inline' })
  m.rpc(6, 'ui/download-file', {}); assert.equal(m.out.at(-1).error.code, -32601)
  m.rpc(7, 'sampling/createMessage', {}); assert.equal(m.out.at(-1).error.code, -32601)
  m.host.receive({ jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { width: 300, height: 321 } })
  assert.equal(m.log.at(-1), 'size 321')
})

test('a flood is capped at 16 requests in flight; an oversized message is refused', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const m = mk({ callTool: async () => (await gate, { content: [] }) }); m.init()
  for (let i = 0; i < 20; i++) m.rpc(100 + i, 'tools/call', { name: 'x' })
  assert.equal(m.out.filter((x) => x.error?.code === -32000).length, 4)
  release(); await m.tick()
  m.rpc(300, 'ui/update-model-context', { content: [{ type: 'text', text: 'x'.repeat(300_000) }] }); assert.equal(m.out.at(-1).error.code, -32600)
})

test('host context changes (theme) are sent as a delta, and only after initialize', () => {
  const m = mk(); m.setTheme('dark'); m.host.updateContext(); assert.equal(m.out.length, 0)
  m.init(); const n = m.out.length; m.setTheme('light'); m.host.updateContext()
  assert.deepEqual(m.out.slice(n).map((x) => [x.method, x.params]), [['ui/notifications/host-context-changed', { theme: 'light' }]])
})

test('teardown asks the view to wrap up, waits for its answer, then stops posting', async () => {
  const m = mk(); m.init(); const p = m.host.teardown()
  const req = m.out.at(-1); assert.equal(req.method, 'ui/resource-teardown')
  m.host.receive({ jsonrpc: '2.0', id: req.id, result: {} }); await p
  const n = m.out.length; m.rpc(9, 'ping'); assert.equal(m.out.length, n)
})

test('tool-cancelled is sent after initialize', () => {
  const m = mk(); m.init(); m.host.cancel('stopped'); assert.deepEqual(m.out.at(-1), { jsonrpc: '2.0', method: 'ui/notifications/tool-cancelled', params: { reason: 'stopped' } })
})

test('style variables map the app tokens to the MCP Apps names', () => {
  const v = styleVariables((n) => ({ '--bg': ' #fff', '--text': '#111' }[n] ?? ''))
  assert.deepEqual(v, { '--color-background-primary': '#fff', '--color-text-primary': '#111' })
})
