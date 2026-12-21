import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CATALOG, type Rec } from './catalog.js'
import { hasMcp, recommend, type Env } from './resolve.js'

const base: Env = { connected: () => false, dismissed: new Set(), sandbox: true, blocked: () => undefined, text: '' }
const ids = (e: Partial<Env>) => recommend(CATALOG, { ...base, ...e }).items.map((i) => i.id)

test('connected items drop out', () => {
  assert.ok(ids({}).includes('google'))
  assert.ok(!ids({ connected: (r) => r.id === 'google' }).includes('google'))
})

test('dismissed items are hidden and counted', () => {
  const r = recommend(CATALOG, { ...base, dismissed: new Set(['mcp-github']) })
  assert.ok(!r.items.some((i) => i.id === 'mcp-github'))
  assert.equal(r.hidden, 1)
  const gone = recommend(CATALOG, { ...base, dismissed: new Set(['mcp-github']), connected: (r) => r.id === 'mcp-github' })
  assert.equal(gone.hidden, 0) // connected wins: nothing to restore
})

test('local programs are unavailable with a reason where there is no sandbox, and sort last', () => {
  const local: Rec = { id: 'mcp-localrow', name: 'Local row', benefit: 'x', icon: 'file', how: { kind: 'local', command: 'npx', args: ['-y', 'some-pkg'], envNames: ['TOKEN'] } }
  const cat = [...CATALOG, local]
  const r = recommend(cat, { ...base, sandbox: false }).items
  const row = r.find((i) => i.id === 'mcp-localrow')!
  assert.equal(row.available, false)
  assert.match(row.reason!, /Mac/)
  assert.equal(r.find((i) => i.id === 'mcp-github')!.available, true)
  assert.deepEqual(r.slice(-1).map((i) => i.available), [false])
  assert.ok(recommend(cat, base).items.every((i) => i.available))
})

test('a turned-off app is unavailable with its reason', () => {
  const r = recommend(CATALOG, { ...base, blocked: (x) => (x.id === 'google' ? 'Google is turned off in Settings.' : undefined) }).items
  assert.equal(r.find((i) => i.id === 'google')!.reason, 'Google is turned off in Settings.')
})

test('Bots that mention a domain float its items up, order otherwise kept', () => {
  const plain = ids({})
  const first = recommend(CATALOG, { ...base, text: 'Triage my GitHub pull requests' }).items
  assert.equal(first[0]!.id, 'mcp-github')
  assert.equal(first[0]!.relevant, true)
  assert.deepEqual(plain.filter((i) => !first.find((f) => f.id === i)?.relevant), first.filter((f) => !f.relevant).map((f) => f.id))
})

test('hasMcp matches a stored server by URL or by package', () => {
  const gh = CATALOG.find((r) => r.id === 'mcp-github')!
  const local: Rec = { id: 'mcp-localrow', name: 'Local row', benefit: 'x', icon: 'file', how: { kind: 'local', command: 'npx', args: ['-y', '@scope/some-pkg'], envNames: [] } }
  assert.ok(hasMcp([{ url: 'https://API.githubcopilot.com/mcp' }], gh))
  assert.ok(!hasMcp([{ url: 'https://example.com/mcp' }], gh))
  assert.ok(hasMcp([{ url: '', stdio: { args: ['-y', '@scope/some-pkg'] } }], local))
  assert.ok(!hasMcp([{ url: '', stdio: { args: ['-y', 'other'] } }], local))
})

test('hasMcp also matches a stored server by integration id, with or without a matching URL', () => {
  const c7 = CATALOG.find((r) => r.id === 'mcp-context7')!
  assert.ok(hasMcp([{ url: 'https://elsewhere.example/mcp', integration: { id: 'context7' } }], c7))
  assert.ok(hasMcp([{ url: '', integration: { id: 'context7' } }], c7))
  assert.ok(!hasMcp([{ url: 'https://elsewhere.example/mcp', integration: { id: 'notion' } }], c7))
  assert.ok(hasMcp([{ url: 'https://mcp.context7.com/mcp/' }], c7)) // an old record (no id) still matches by URL
})

test('Recommended no longer lists the rows the integrations catalog replaces or that cannot work', () => {
  const ids = CATALOG.map((r) => r.id)
  for (const gone of ['mcp-linear', 'mcp-notion', 'mcp-sentry', 'mcp-atlassian']) assert.ok(!ids.includes(gone), gone)
  for (const kept of ['google', 'claude-plan', 'chatgpt', 'imessage', 'vault', 'mcp-github', 'mcp-context7', 'mcp-deepwiki']) assert.ok(ids.includes(kept), kept)
  for (const r of CATALOG) if (r.how.kind === 'mcp') assert.ok(!/\/sse$/.test(r.how.url))
})

test('Context7 and DeepWiki open their Settings > Integrations card instead of the generic Add dialog (INT-5-2)', () => {
  for (const id of ['context7', 'deepwiki']) {
    const r = CATALOG.find((x) => x.id === `mcp-${id}`)!
    assert.deepEqual(r.how, { kind: 'navigate', target: `settings:integrations/${id}`, label: 'Connect' })
    assert.equal(r.integration, id)
    assert.ok(hasMcp([{ url: 'https://x.example/mcp', integration: { id } }], r)) // a connected catalog server counts as done
    assert.ok(!hasMcp([], r))
  }
})

test('catalog ids are unique, MCP urls are https', () => {
  assert.equal(new Set(CATALOG.map((r) => r.id)).size, CATALOG.length)
  for (const r of CATALOG as Rec[]) if (r.how.kind === 'mcp') assert.match(r.how.url, /^https:\/\//)
})
