import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deps } from '../packages/net.js'
import { assertPublicHost } from './servers.js'

test('package MCP hosts that resolve to private addresses are refused', async () => {
  const real = deps.resolve
  try {
    deps.resolve = async () => [{ address: '127.0.0.1', family: 4 }]
    await assert.rejects(assertPublicHost('https://127.0.0.1.nip.io/mcp'), /private or local/)
    await assert.rejects(assertPublicHost('https://[::1]/mcp'), /private or local/)
    deps.resolve = async () => [{ address: '93.184.216.34', family: 4 }]
    await assertPublicHost('https://mcp.acme.example/mcp')
  } finally { deps.resolve = real }
})
