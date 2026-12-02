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
  const r = recommend(CATALOG, { ...base, sandbox: false }).items
  const notion = r.find((i) => i.id === 'mcp-notion')!
  assert.equal(notion.available, false)
  assert.match(notion.reason!, /Mac/)
  assert.equal(r.find((i) => i.id === 'mcp-github')!.available, true)
  assert.deepEqual(r.slice(-2).map((i) => i.available), [false, false])
  assert.ok(recommend(CATALOG, base).items.every((i) => i.available))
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
  const notion = CATALOG.find((r) => r.id === 'mcp-notion')!
  assert.ok(hasMcp([{ url: 'https://API.githubcopilot.com/mcp' }], gh))
  assert.ok(!hasMcp([{ url: 'https://example.com/mcp' }], gh))
  assert.ok(hasMcp([{ url: '', stdio: { args: ['-y', '@notionhq/notion-mcp-server'] } }], notion))
  assert.ok(!hasMcp([{ url: '', stdio: { args: ['-y', 'other'] } }], notion))
})

test('catalog ids are unique, MCP urls are https', () => {
  assert.equal(new Set(CATALOG.map((r) => r.id)).size, CATALOG.length)
  for (const r of CATALOG as Rec[]) if (r.how.kind === 'mcp') assert.match(r.how.url, /^https:\/\//)
})
