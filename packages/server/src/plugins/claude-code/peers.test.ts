import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Principal } from '@boathouse/protocol'
import { scopeAllows } from '../../auth.js'
import type { Ctx } from '../../ctx.js'
import plugin from './index.js'
import { isPeerUrl } from './peers.js'

const ctx = { plugins: { list: () => [plugin] } } as unknown as Ctx
const scoped: Principal = { kind: 'owner', via: 'd1', scope: 'code' }

describe('linked servers', () => {
  it('only links over TLS, loopback or a tailnet', () => {
    assert.ok(isPeerUrl('https://box.example.com'))
    assert.ok(isPeerUrl('http://100.101.2.3:4000'))
    assert.ok(isPeerUrl('http://127.0.0.1:4000'))
    assert.ok(!isPeerUrl('http://192.168.1.5:4000'))
    assert.ok(!isPeerUrl('http://example.com'))
    assert.ok(!isPeerUrl('ftp://100.64.0.1'))
  })
  it('a code-scoped token reaches coding sessions and nothing else', () => {
    for (const ok of ['/api/claude-code/sessions', '/api/claude-code/sessions/abc/send', '/api/claude-code/browse', '/api/approvals/x/resolve', '/api/devices/me', '/api/instance']) assert.ok(scopeAllows(ctx, scoped, ok), ok)
    for (const no of ['/api/settings', '/api/devices', '/api/devices/pair/start', '/api/claude-code/config', '/api/claude-code/cli/mcp', '/api/claude-code/sessionsX', '/api/agents', '/events']) assert.ok(!scopeAllows(ctx, scoped, no), no)
    assert.ok(scopeAllows(ctx, { kind: 'owner' }, '/api/settings'))
  })
})
