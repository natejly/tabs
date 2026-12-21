import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import raw from './catalog.json'
import { loadCatalog, normUrl, secretReason, tableOf, type Entry } from './schema.js'

const good = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'demo', name: 'Demo', description: 'A demo service.', category: 'work', icon: 'file', homepage: 'https://demo.example.com', status: 'unverified',
  server: { url: 'https://mcp.demo.example.com/mcp' }, auth: { kind: 'oauth', client: 'dcr' }, ...over,
})
const only = (e: Record<string, unknown>) => loadCatalog([e])
const rejected = (e: Record<string, unknown>, why?: RegExp) => {
  const r = only(e)
  assert.equal(r.entries.length, 0, JSON.stringify(e))
  assert.equal(r.dropped.length, 1)
  if (why) assert.match(r.dropped[0]!.reason, why)
}

test('the bundled catalog loads with zero drops and the release 1 ids', () => {
  const r = loadCatalog(raw)
  assert.deepEqual(r.dropped, [])
  assert.deepEqual(r.entries.map((e) => e.id), ['notion', 'linear', 'sentry', 'airtable', 'context7', 'deepwiki', 'slack', 'atlassian', 'figma', 'microsoft-365', 'asana', 'hubspot'])
})

test('every shipped entry is unverified, trusts no read-only hints and has empty tool tables', () => {
  for (const e of loadCatalog(raw).entries) {
    assert.equal(e.status, 'unverified', e.id)
    assert.ok(!e.tools?.trustReadOnlyHints, e.id)
    assert.deepEqual(e.tools?.risky ?? {}, {}, e.id)
    assert.deepEqual(e.tools?.reads ?? [], [], e.id)
  }
})

test('shipped URLs are the design table, stubs have no server, slack is bring-your-own-app', () => {
  const by = Object.fromEntries(loadCatalog(raw).entries.map((e) => [e.id, e]))
  assert.equal(by.notion!.server!.url, 'https://mcp.notion.com/mcp')
  assert.equal(by.linear!.server!.url, 'https://mcp.linear.app/mcp')
  assert.deepEqual(by.linear!.server!.variants!.map((v) => [v.id, v.url]), [['full', 'https://mcp.linear.app/mcp'], ['readonly', 'https://mcp.linear.app/mcp/readonly']])
  assert.equal(by.sentry!.server!.url, 'https://mcp.sentry.dev/mcp')
  assert.equal(by.airtable!.server!.url, 'https://mcp.airtable.com/mcp')
  assert.equal(by.context7!.server!.url, 'https://mcp.context7.com/mcp')
  assert.equal(by.deepwiki!.server!.url, 'https://mcp.deepwiki.com/mcp')
  assert.equal(by.slack!.server!.url, 'https://mcp.slack.com/mcp')
  assert.equal(by.slack!.needs, 'vendor-app')
  const sa = by.slack!.auth as { kind: string; client: string; redirectPorts?: number[]; byo?: unknown }
  assert.deepEqual([sa.kind, sa.client, sa.redirectPorts], ['oauth', 'byo', [48721, 48722, 48723]]) // INT-4: fixed ports and the app manifest
  assert.ok(sa.byo)
  for (const id of ['atlassian', 'figma', 'microsoft-365', 'asana', 'hubspot']) assert.ok(by[id]!.needs && by[id]!.blocker && !by[id]!.server && !by[id]!.auth, id)
  for (const id of ['notion', 'linear', 'sentry', 'airtable']) assert.deepEqual(by[id]!.auth, { kind: 'oauth', client: 'dcr' })
  for (const id of ['context7', 'deepwiki']) assert.deepEqual(by[id]!.auth, { kind: 'none' })
})

test('the shipped file holds no secret and no credential-shaped key', () => {
  const text = fs.readFileSync(new URL('./catalog.json', import.meta.url), 'utf8')
  assert.doesNotMatch(text, /clientSecret|client_secret|"token"|apiKey|password/i)
  assert.equal(secretReason(text.replace(/\s+/g, ' ')), undefined)
})

test('shipped icons exist in the desktop icon set', () => {
  const src = fs.readFileSync(new URL('../../../../desktop/src/renderer/src/components/icons.tsx', import.meta.url), 'utf8')
  const names = new Set([...src.slice(0, src.indexOf('export type IconName')).matchAll(/^ {2}([a-z]+):/gm)].map((m) => m[1]))
  for (const e of loadCatalog(raw).entries) assert.ok(names.has(e.icon), `${e.id}: ${e.icon}`)
})

test('a good entry loads', () => assert.equal(only(good()).entries.length, 1))

test('server URLs must be public https with no credentials, query, fragment or odd port', () => {
  for (const url of ['http://mcp.demo.example.com/mcp', 'https://user:pw@mcp.demo.example.com/mcp', 'https://mcp.demo.example.com/mcp?x=1', 'https://mcp.demo.example.com/mcp#f', 'https://mcp.demo.example.com:8443/mcp', 'https://localhost/mcp', 'https://10.0.0.5/mcp', 'https://[::1]/mcp', 'https://foo.local/mcp', 'https://foo.internal/mcp', 'https://a.localhost/mcp', 'https://intranet/mcp', 'https://127.0.0.1/mcp', 'https://metadata.google.internal./mcp', 'https://foo.localhost./x', 'https://foo.local./x', 'https://nas.lan/mcp', 'https://x.home.arpa/mcp', 'https://a..example.com/mcp'])
    rejected(good({ server: { url } }), /URL/)
  assert.equal(only(good({ server: { url: 'https://mcp.demo.example.com:443/mcp' } })).entries.length, 1)
  assert.equal(only(good({ server: { url: 'https://8.8.8.8/mcp' } })).entries.length, 1)
})

test('a variant URL follows the same rules and cannot name another host', () => {
  rejected(good({ server: { url: 'https://mcp.demo.example.com/mcp', variants: [{ id: 'ro', name: 'RO', url: 'http://mcp.demo.example.com/ro' }] } }))
  rejected(good({ server: { url: 'https://mcp.demo.example.com/mcp', variants: [{ id: 'ro', name: 'RO', url: 'https://evil.example.org/ro' }] } }), /other than the entry's own/)
  rejected(good({ server: { url: 'https://mcp.demo.example.com/mcp', variants: [{ id: 'ro', name: 'A', url: 'https://mcp.demo.example.com/a' }, { id: 'ro', name: 'B', url: 'https://mcp.demo.example.com/b' }] } }), /duplicate variant/)
})

test('duplicate ids keep the first; an id of a built-in plugin is dropped', () => {
  const r = loadCatalog([good(), good({ name: 'Other' })])
  assert.deepEqual(r.entries.map((e) => e.name), ['Demo'])
  assert.match(r.dropped[0]!.reason, /duplicate/)
  const t = loadCatalog([good({ id: 'mcp' })], { taken: (id) => id === 'mcp' })
  assert.equal(t.entries.length, 0)
  assert.match(t.dropped[0]!.reason, /built-in/)
})

test('risky classes: only send, post, delete, invite, share, pay', () => {
  for (const c of ['write', 'foo', 'read']) rejected(good({ tools: { risky: { do_it: c } } }))
  rejected(good({ tools: { risky: { 'bad name!': 'send' } } }))
  rejected(good({ tools: { risky: JSON.parse('{"__proto__":"send"}') } }))
  rejected(good({ tools: { reads: ['__proto__'] } }))
  assert.equal(only(good({ tools: { risky: { a: 'send', b: 'post', c: 'delete', d: 'invite', e: 'share', f: 'pay' } } })).entries.length, 1)
})

test('unknown keys are rejected, so no secret field can ride along', () => {
  rejected(good({ clientSecret: 'x' }))
  rejected(good({ token: 'x' }))
  rejected(good({ auth: { kind: 'oauth', client: 'dcr', clientSecret: 'x' } }))
  rejected(good({ server: { url: 'https://mcp.demo.example.com/mcp', apiKey: 'x' } }))
})

test('a credential-looking value is rejected in free text and in a public client id', () => {
  rejected(good({ description: 'Use sk_live_abcdefgh12345678 here' }), /credential/)
  rejected(good({ description: 'token xoxb-123-456' }), /credential/)
  rejected(good({ description: 'ghp_abcdefghijklmnop' }), /credential/)
  rejected(good({ description: 'Bearer abc123' }), /credential/)
  rejected(good({ description: 'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.sig' }), /credential/)
  rejected(good({ auth: { kind: 'oauth', client: { public: 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5' } } }), /credential/)
  assert.equal(only(good({ auth: { kind: 'oauth', client: { public: 'my-public-client-id' } } })).entries.length, 1)
})

test('the credential scan has no false positive on a git sha, a UUID or the shipped URLs', () => {
  assert.equal(secretReason('3f786850e387550fdab836ed7e6dc881de23001b'), undefined)
  assert.equal(secretReason('123e4567-e89b-12d3-a456-426614174000'), undefined)
  assert.equal(secretReason('https://mcp.linear.app/mcp/readonly'), undefined)
  assert.equal(only(good({ description: 'Build 3f786850e387550fdab836ed7e6dc881de23001b' })).entries.length, 1)
})

test('auth shape: oauth needs a client; none carries no client, scopes or ports', () => {
  rejected(good({ auth: { kind: 'oauth' } }))
  rejected(good({ auth: { kind: 'none', client: 'dcr' } }))
  rejected(good({ auth: { kind: 'none', scopes: ['a'] } }))
  rejected(good({ auth: { kind: 'none', redirectPorts: [5555] } }))
  assert.equal(only(good({ auth: { kind: 'none' } })).entries.length, 1)
})

test('an entry without needs must have server and auth; a needs stub may omit them', () => {
  const { server: _s, auth: _a, ...bare } = good()
  rejected(bare)
  rejected({ ...bare, auth: { kind: 'none' } })
  assert.equal(only({ ...bare, needs: 'tenant-admin', blocker: 'An admin has to approve it.' }).entries.length, 1)
  rejected({ ...bare, needs: 'tenant-admin' }, /blocker/)
  rejected({ ...bare, needs: 'nope', blocker: 'x' })
})

test('status, homepage and lengths are enforced', () => {
  rejected(good({ status: 'beta' }))
  rejected(good({ homepage: 'http://demo.example.com' }))
  rejected(good({ docs: 'javascript:alert(1)' }))
  rejected(good({ name: 'x'.repeat(41) }))
  rejected(good({ description: 'x'.repeat(161) }))
  rejected(good({ id: 'Bad_Id' }))
})

test('a bad entry is dropped with its reason and the rest load', () => {
  const logs: string[] = []
  const r = loadCatalog([good({ id: 'one' }), good({ id: 'two', server: { url: 'http://x.example.com' } }), good({ id: 'three' }), 42], { log: (m) => logs.push(m) })
  assert.deepEqual(r.entries.map((e) => e.id), ['one', 'three'])
  assert.equal(r.dropped.length, 2)
  assert.equal(r.dropped[0]!.id, 'two')
  assert.match(r.dropped[0]!.reason, /server\.url/)
  assert.equal(logs.length, 2)
  assert.equal(loadCatalog({ not: 'a list' }).entries.length, 0)
})

test('tableOf maps post to send and invite, share, pay to delete', () => {
  const e = only(good({ tools: { risky: { a: 'send', b: 'post', c: 'delete', d: 'invite', e: 'share', f: 'pay' }, reads: ['r'] } })).entries[0] as Entry
  assert.deepEqual(tableOf(e), { risky: { a: 'send', b: 'send', c: 'delete', d: 'delete', e: 'delete', f: 'delete' }, reads: ['r'] })
  assert.deepEqual(tableOf(only(good()).entries[0]!), { risky: {}, reads: [] })
})

test('normUrl ignores case, a trailing slash and the default port, but not the path', () => {
  assert.equal(normUrl('HTTPS://MCP.Demo.example.com:443/mcp/'), normUrl('https://mcp.demo.example.com/mcp'))
  assert.notEqual(normUrl('https://mcp.demo.example.com/mcp'), normUrl('https://mcp.demo.example.com/mcp/readonly'))
})
