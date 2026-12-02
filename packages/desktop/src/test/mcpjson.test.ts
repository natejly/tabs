import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseMcpJson } from '../renderer/src/lib/mcpJson'

test('Claude Desktop / Cursor block: command servers keep args and env, url servers keep the bearer token', () => {
  const r = parseMcpJson(JSON.stringify({ mcpServers: {
    files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'], env: { A: 'b', N: 1 } },
    remote: { url: 'https://x.example/mcp', headers: { Authorization: 'Bearer abc', 'X-Other': '1' } },
  } }))
  assert.equal(r.error, undefined)
  assert.deepEqual(r.servers[0], { name: 'files', kind: 'local', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/tmp'], env: { A: 'b', N: '1' } })
  assert.deepEqual(r.servers[1], { name: 'remote', kind: 'remote', url: 'https://x.example/mcp', token: 'abc', ignored: ['X-Other'] })
})

test('also accepts a bare map, a single entry and the VS Code "servers" key; rejects junk without throwing', () => {
  assert.equal(parseMcpJson('{"a":{"command":"uvx","args":["x"]}}').servers[0]!.name, 'a')
  assert.equal(parseMcpJson('{"command":"node","args":["s.js"]}').servers[0]!.kind, 'local')
  assert.equal(parseMcpJson('{"servers":{"v":{"url":"https://v.example/mcp"}}}').servers[0]!.kind, 'remote')
  assert.match(parseMcpJson('nope').error!, /valid JSON/)
  assert.match(parseMcpJson('{"mcpServers":{"x":{"args":[]}}}').error!, /neither a command nor a url/)
  assert.match(parseMcpJson('{"mcpServers":{"x":{"command":"a","args":"b"}}}').error!, /args must be a list/)
  assert.match(parseMcpJson('[]').error!, /object/)
})
