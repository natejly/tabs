import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FakeClaude, makeCtx } from '../../testutil.js'
import { acpServers, secretFree } from './acpwire.js'
import { parse, signature, store, type CodeMcp } from './model.js'

test('an ACP agent gets the shared servers that hold no key it could print, and nothing while sharing is off', async () => {
  const { ctx, cleanup } = makeCtx(new FakeClaude([]))
  const add = (b: Record<string, unknown>): CodeMcp => { const r = parse(ctx, { enabled: true, ...b }); const ok = { ...r, approvedSig: signature(r) }; store(ctx).put(ok); return ok }
  const s = { id: 's1', trusted: true }, say: string[] = []
  const get = (http = true) => acpServers(ctx, s, { http }, (t) => say.push(t))
  try {
    add({ name: 'plain', type: 'stdio', command: 'docs-mcp', args: ['--root', 'x'], env: { LEVEL: 'info' } })
    add({ name: 'open', type: 'http', url: 'https://example.com/mcp' })
    const held = [
      add({ name: 'envsecret', type: 'stdio', command: 'a', env: { X: { value: 'v', secret: true } } }),
      add({ name: 'named', type: 'stdio', command: 'a', env: { GITHUB_TOKEN: 'abc' } }),
      add({ name: 'argsecret', type: 'stdio', command: 'a', args: ['--token', 'abcdef123456'] }),
      add({ name: 'ref', type: 'stdio', command: 'a', env: { V: '${HOME}' } }),
      add({ name: 'headers', type: 'http', url: 'https://example.com/mcp', headers: { Authorization: 'Bearer z' } }),
    ]
    assert.deepEqual(await get(), {}) // sharing is off
    ctx.settings.put({ plugins: { 'code-mcp': { share: true } } }, 'owner')
    for (const r of held) assert.equal(secretFree(r), false, r.name)
    assert.deepEqual(Object.keys(await get()).sort(), ['open', 'plain'])
    assert.ok(held.every((r) => say.some((n) => n.startsWith(`${r.name} was left out`))))
    assert.deepEqual(Object.keys(await get(false)), ['plain'])
    assert.deepEqual(await acpServers(ctx, { id: 's2', trusted: false }, { http: true }, () => {}), {}) // not the owner's session
    ctx.settings.put({ plugins: { 'code-mcp': { share: true, gateway: true } } }, 'owner')
    const via = (await get()).headers as { url: string; headers: { name: string; value: string }[] }
    assert.match(via.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp\/up\/headers$/)
    assert.ok(!JSON.stringify(via).includes('Bearer z'))
  } finally { cleanup() }
})
