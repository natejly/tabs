import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { newRec } from './fakesdk.js'
import { ask } from './prompts.js'
import { taintFromView } from './routes.mcpapps.js'
import { sessions } from './store.js'

// sec-3-02 / sec-3-03: what a third-party MCP app view says or asks is never the Bot's own call.
async function run(skip: boolean, name: string, view?: true) {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const agentId = ctx.agents.ensureMain().id
    if (skip) ctx.agents.update(agentId, { skipPermissions: true })
    const r = newRec(agentId, '/tmp', { state: 'running', live: true })
    sessions(ctx).put(r)
    const ac = new AbortController()
    const p = ask(ctx, r, name, { text: 'x' }, ac.signal, view ? { view } : {})
    const out = await Promise.race([p.then((v) => v.behavior), new Promise<string>((res) => setTimeout(() => res('carded'), 300))])
    ac.abort()
    return out
  } finally { cleanup() }
}

test('Skip waives the Bot\'s own MCP call but not the same call asked for by an app view', async () => {
  assert.equal(await run(true, 'mcp__srv__write'), 'allow')
  assert.equal(await run(true, 'mcp__srv__write', true), 'carded')
  assert.equal(await run(true, 'mcp__srv__ui_message', true), 'carded')
})

test('a view\'s model context or message taints the session, once and with its source named', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  try {
    const r = newRec(ctx.agents.ensureMain().id, '/tmp', { state: 'running' })
    sessions(ctx).put(r)
    taintFromView(ctx, r.id, 'my<srv>')
    taintFromView(ctx, r.id, 'my<srv>')
    const s = sessions(ctx).get(r.id)!
    assert.equal(s.tainted, true)
    assert.deepEqual(s.taintSources, ['mcp-app:my_srv_'])
    taintFromView(ctx, 'no-such-session', 'x') // no throw
  } finally { cleanup() }
})

import { elicitUrl, secretish } from './elicit.js'
test('coding-session elicitation: secret-shaped forms and non-https links are refused', () => {
  const f = (properties: Record<string, unknown>, message?: string) => secretish({ type: 'object', properties }, message)
  assert.equal(f({ city: { type: 'string', title: 'City' } }, 'Which city?'), false)
  assert.equal(f({ v: { type: 'string' } }, 'Enter your bank PIN'), true)
  assert.equal(f({ apiKey: { type: 'string' } }), true)
  assert.equal(f({ 'pass​word': { type: 'string' } }), true)
  assert.equal(f({ x: { type: 'string', default: 'ghp_' + 'a'.repeat(36) } }), true)
  assert.equal(f({ x: { type: 'string', enum: ['a', 'Your one-time code'] } }), true)
  assert.equal(f({ x: { type: 'string', format: 'password' } }), true)
  assert.equal(elicitUrl('https://example.com/a')?.host, 'example.com')
  assert.equal(elicitUrl('http://localhost:3000/cb')?.host, 'localhost:3000')
  for (const bad of ['http://example.com/a', 'http://localhost.evil.com/', 'https://u:p@example.com/', 'javascript:alert(1)', 'file:///etc/passwd', 'nope', undefined]) assert.equal(elicitUrl(bad), undefined, String(bad))
})

test('coding-session elicitation: key/code wording and nested, array and anyOf fields are caught', () => {
  const s = (schema: Record<string, unknown>, m?: string) => secretish(schema, m)
  assert.equal(s({ properties: { key: { type: 'string' } } }), true)
  assert.equal(s({ properties: { apikey: { type: 'string' } } }), true)
  assert.equal(s({ properties: { auth: { type: 'string' } } }), true)
  assert.equal(s({ properties: { x: { type: 'string' } } }, 'Please enter your key'), true)
  assert.equal(s({ properties: { x: { type: 'string' } } }, 'Paste the code from your authenticator'), true)
  assert.equal(s({ properties: { a: { type: 'object', properties: { token: { type: 'string' } } } } }), true)
  assert.equal(s({ properties: { a: { type: 'array', items: { type: 'object', properties: { password: { type: 'string' } } } } } }), true)
  assert.equal(s({ properties: { a: { anyOf: [{ type: 'string' }, { type: 'object', properties: { secret: { type: 'string' } } }] } } }), true)
  assert.equal(s({ properties: { city: { type: 'string' } } }, 'Which city?'), false)
})
