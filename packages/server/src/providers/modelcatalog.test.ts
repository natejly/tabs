import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, test } from 'node:test'
import { DEFAULT_MODEL, FALLBACK_CLAUDE_MODELS } from '@boathouse/protocol'
import { capsOf } from './caps.js'
import { claudePlanRows, usableIn } from './keys.js'
import { catalogStatus, claudeCatalog, claudeFamily, claudeVersion, fetchAnthropicModels, loadCatalog, parseModelsPage, refreshCatalog, REFRESH_MS, resetCatalog, resolveClaudeAlias, sortNewest } from './modelcatalog.js'
import { describeModel, normModel, priceOf, splitModel, tierModel } from './models.js'

const tmp = (): string => fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'))
const ctxOf = (dataRoot: string) => ({ cfg: { dataRoot } }) as Parameters<typeof refreshCatalog>[0]
const row = (id: string, name: string, created: string, extra: Record<string, unknown> = {}) => ({ type: 'model', id, display_name: name, created_at: created, ...extra })
const OPUS_56 = row('claude-opus-5-6', 'Claude Opus 5.6', '2026-12-15T00:00:00Z', { max_input_tokens: 2_000_000, max_tokens: 128_000 })
const OPUS_55 = row('claude-opus-5-5', 'Claude Opus 5.5', '2026-09-01T00:00:00Z')
const SONNET_55 = row('claude-sonnet-5-5', 'Claude Sonnet 5.5', '2026-10-01T00:00:00Z')
const HAIKU_55 = row('claude-haiku-5-5', 'Claude Haiku 5.5', '2026-08-01T00:00:00Z')
const NOVA = row('claude-nova-1', 'Claude Nova 1', '2026-11-01T00:00:00Z', { max_input_tokens: 300_000 })

/** A Models API stand-in: pages of `size`, walked by after_id; records each request. */
function fakeApi(rows: ReturnType<typeof row>[], size = 2) {
  const calls: { url: URL; headers: Record<string, string> }[] = []
  const f = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({ url, headers: init?.headers as Record<string, string> })
    const after = url.searchParams.get('after_id')
    const at = after ? rows.findIndex((r) => r.id === after) + 1 : 0
    const data = rows.slice(at, at + size)
    return new Response(JSON.stringify({ data, has_more: at + size < rows.length, first_id: data[0]?.id ?? null, last_id: data.at(-1)?.id ?? null }), { status: 200 })
  }) as typeof fetch
  return { f, calls }
}
const failing = (status: number) => (async () => new Response('{"error":"no"}', { status })) as unknown as typeof fetch

afterEach(() => resetCatalog())

test('a Models API page is parsed: id, display name, created_at and the context window; rows that are not Claude ids are dropped', () => {
  const p = parseModelsPage({ data: [OPUS_56, { id: 'not-a-claude-model' }, { nope: 1 }, 'x', row('claude-haiku-5-5', '', 'not a date')], has_more: true, last_id: 'claude-haiku-5-5' })
  assert.deepEqual(p.models, [
    { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', createdAt: Date.parse('2026-12-15T00:00:00Z'), contextWindow: 2_000_000, maxOutput: 128_000 },
    { id: 'claude-haiku-5-5' },
  ])
  assert.equal(p.hasMore, true)
  assert.equal(p.lastId, 'claude-haiku-5-5')
  assert.deepEqual(parseModelsPage(null), { models: [], hasMore: false })
  assert.deepEqual(parseModelsPage({ data: 'x' }), { models: [], hasMore: false })
})

test('families and versions are read from the id, for any family and both id shapes', () => {
  assert.equal(claudeFamily('claude-opus-5-6'), 'opus')
  assert.equal(claudeFamily('claude-3-5-sonnet-20241022'), 'sonnet')
  assert.equal(claudeFamily('claude-nova-1'), 'nova')
  assert.equal(claudeFamily('gpt-6'), undefined)
  assert.deepEqual(claudeVersion('claude-opus-4-1-20250805'), [4, 1])
  assert.deepEqual(claudeVersion('claude-3-5-sonnet-20241022'), [3, 5])
  assert.deepEqual(claudeVersion('claude-opus-5-6'), [5, 6])
})

test('the list is sorted newest first by created_at; rows without a date fall back to the version number', () => {
  const p = parseModelsPage({ data: [HAIKU_55, OPUS_55, OPUS_56, SONNET_55] })
  assert.deepEqual(sortNewest(p.models).map((m) => m.id), ['claude-opus-5-6', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'])
  assert.deepEqual(sortNewest([{ id: 'claude-opus-5' }, { id: 'claude-opus-5-6' }, { id: 'claude-opus-4-8' }, { id: 'claude-opus-5-5' }]).map((m) => m.id), ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-opus-4-8'])
})

test('every page is fetched (after_id), with the API key header and the version header, and never both auth headers', async () => {
  const { f, calls } = fakeApi([HAIKU_55, OPUS_55, SONNET_55, OPUS_56, NOVA], 2)
  const models = await fetchAnthropicModels(f, { apiKey: 'sk-test-key' })
  assert.deepEqual(models.map((m) => m.id), ['claude-opus-5-6', 'claude-nova-1', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5'])
  assert.equal(calls.length, 3)
  assert.deepEqual(calls.map((c) => c.url.searchParams.get('after_id')), [null, 'claude-opus-5-5', 'claude-opus-5-6'])
  assert.equal(calls[0]!.url.origin + calls[0]!.url.pathname, 'https://api.anthropic.com/v1/models')
  assert.equal(calls[0]!.headers['x-api-key'], 'sk-test-key')
  assert.equal(calls[0]!.headers['anthropic-version'], '2023-06-01')
  assert.equal(calls[0]!.headers.authorization, undefined)

  const oauth = fakeApi([OPUS_56])
  await fetchAnthropicModels(oauth.f, { token: 'tok' })
  assert.equal(oauth.calls[0]!.headers.authorization, 'Bearer tok')
  assert.equal(oauth.calls[0]!.headers['anthropic-beta'], 'oauth-2025-04-20')
  assert.equal(oauth.calls[0]!.headers['x-api-key'], undefined)
})

test('a page that repeats its cursor ends the walk, and a refused request says only the status (no key in the message)', async () => {
  let n = 0
  const loop = (async () => { n++; return new Response(JSON.stringify({ data: [OPUS_56], has_more: true, last_id: 'claude-opus-5-6' }), { status: 200 }) }) as unknown as typeof fetch
  assert.deepEqual((await fetchAnthropicModels(loop, { apiKey: 'k' })).map((m) => m.id), ['claude-opus-5-6'])
  assert.equal(n, 2)
  await assert.rejects(fetchAnthropicModels(failing(401), { apiKey: 'sk-secret-123' }), (e: Error) => /HTTP 401/.test(e.message) && !e.message.includes('sk-secret-123'))
  await assert.rejects(fetchAnthropicModels((async () => { throw new Error('connect ECONNREFUSED sk-secret-123') }) as unknown as typeof fetch, { apiKey: 'sk-secret-123' }), (e: Error) => !e.message.includes('sk-secret-123'))
})

test('an alias is the newest model of its family in the list; exact ids are not aliases', () => {
  const list = parseModelsPage({ data: [HAIKU_55, OPUS_55, OPUS_56, SONNET_55, NOVA] }).models
  assert.equal(resolveClaudeAlias('opus', list), 'claude-opus-5-6')
  assert.equal(resolveClaudeAlias('Opus', list), 'claude-opus-5-6')
  assert.equal(resolveClaudeAlias('sonnet', list), 'claude-sonnet-5-5')
  assert.equal(resolveClaudeAlias('haiku', list), 'claude-haiku-5-5')
  assert.equal(resolveClaudeAlias('nova', list), 'claude-nova-1', 'a family released later needs no code')
  assert.equal(resolveClaudeAlias('latest', list), 'claude-opus-5-6')
  assert.equal(resolveClaudeAlias('best', list), 'claude-opus-5-6')
  assert.equal(resolveClaudeAlias('opus[1m]', list), 'claude-opus-5-6[1m]')
  assert.equal(resolveClaudeAlias('claude-opus-5-5', list), undefined)
  assert.equal(resolveClaudeAlias('gpt', list), undefined)
  assert.equal(resolveClaudeAlias('opus', [{ id: 'claude-sonnet-5-5' }]), 'claude-opus-5-6', 'a list without the family falls back to the built-in one')
})

test('with no list fetched, the built-in fallback serves: the current models, with the ones saved settings name', () => {
  assert.deepEqual(claudeCatalog(), FALLBACK_CLAUDE_MODELS)
  assert.equal(catalogStatus().source, 'fallback')
  assert.deepEqual(FALLBACK_CLAUDE_MODELS.map((m) => m.id), ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5'])
  assert.equal(DEFAULT_MODEL, 'claude-cli:claude-opus-5-5', 'the "never chosen" marker is a fixed string, not the newest model')
  assert.deepEqual(splitModel(DEFAULT_MODEL), { provider: 'claude-cli', id: 'claude-opus-5-5' }, 'a stored Opus 5.5 runs Opus 5.5')
  assert.deepEqual(splitModel('claude-cli:opus'), { provider: 'claude-cli', id: 'claude-opus-5-6' })
  assert.equal(tierModel('claude-cli', 'medium'), 'claude-cli:claude-opus-5-6')
  assert.equal(tierModel('claude-cli', 'low'), 'claude-cli:claude-sonnet-5-6')
  const rows = claudePlanRows()
  assert.deepEqual(rows.filter((m) => /claude-cli:claude-/.test(m.id)).map((m) => [m.id, m.label, m.group]), [
    ['claude-cli:claude-opus-5-6', 'Claude Opus 5.6', 'latest'], ['claude-cli:claude-sonnet-5-6', 'Claude Sonnet 5.6', 'latest'], ['claude-cli:claude-haiku-5-5', 'Claude Haiku 5.5', 'latest'],
    ['claude-cli:claude-fable-5-2', 'Claude Fable 5.2', 'latest'], ['claude-cli:claude-opus-5-5', 'Claude Opus 5.5', 'older'], ['claude-cli:claude-sonnet-5-5', 'Claude Sonnet 5.5', 'older'],
  ])
  assert.equal(rows.find((m) => m.id === 'claude-cli:opus')?.hint, 'Now Opus 5.6')
})

test('an exact Claude id no list holds is usable on a connected plan, so it is never swapped for another model; a typo and a signed-out plan are not', () => {
  const connected = ['claude-cli:claude-opus-5-6', 'openai:gpt-6']
  assert.equal(usableIn(connected, 'claude-cli:claude-opus-5-6'), true)
  assert.equal(usableIn(connected, 'claude-cli:claude-opus-5-9'), true)
  assert.equal(usableIn(connected, 'claude-cli:claude-sonnet-6[1m]'), true)
  assert.equal(usableIn(connected, 'claude-cli:claude-haiku-4-5-20251001'), true)
  assert.equal(usableIn(connected, 'claude-cli:claude-nonesuch'), false)
  assert.equal(usableIn(connected, 'claude-cli:claude-nonesuch-5-6'), false, 'a family no list knows')
  assert.equal(usableIn(connected, 'openai:gpt-9'), false)
  assert.equal(usableIn(['openai:gpt-6'], 'claude-cli:claude-opus-5-9'), false, 'the plan is not connected')
})

test('a fetched list replaces the fallback: a new id shows in the picker rows, aliases and tiers follow it, and saved ids keep working', async () => {
  const root = tmp()
  const { f } = fakeApi([HAIKU_55, OPUS_55, SONNET_55, OPUS_56, NOVA])
  const st = await refreshCatalog(ctxOf(root), { fetch: f, auth: { apiKey: 'k' }, now: () => 1000 })
  assert.deepEqual(st, { source: 'api', at: 1000, cached: false, count: 5 })

  const rows = claudePlanRows()
  const opus56 = rows.find((m) => m.id === 'claude-cli:claude-opus-5-6')
  assert.deepEqual(opus56, { id: 'claude-cli:claude-opus-5-6', label: 'Claude Opus 5.6', hint: 'Best', group: 'latest' })
  assert.equal(rows[0]!.id, 'claude-cli:claude-opus-5-6', 'newest first')
  assert.equal(rows.find((m) => m.id === 'claude-cli:claude-opus-5-5')?.group, 'older')
  assert.equal(rows.find((m) => m.id === 'claude-cli:claude-opus-5-5')?.hint, undefined, 'the family hint sits on the newest only')
  assert.deepEqual(rows.find((m) => m.id === 'claude-cli:claude-nova-1'), { id: 'claude-cli:claude-nova-1', label: 'Claude Nova 1', group: 'latest' }, 'an unknown family is listed, not hidden')
  assert.deepEqual(rows.find((m) => m.id === 'claude-cli:opus'), { id: 'claude-cli:opus', label: 'Newest Opus', hint: 'Now Opus 5.6', group: 'latest' })

  // aliases: stored as written, resolved at use
  assert.equal(normModel('opus'), 'claude-cli:opus')
  assert.equal(normModel('claude-cli:opus'), 'claude-cli:opus')
  assert.deepEqual(splitModel('claude-cli:opus'), { provider: 'claude-cli', id: 'claude-opus-5-6' })
  assert.deepEqual(splitModel('claude-cli:latest'), { provider: 'claude-cli', id: 'claude-opus-5-6' })
  assert.equal(tierModel('claude-cli', 'medium'), 'claude-cli:claude-opus-5-6')
  // saved settings that name an id
  assert.deepEqual(splitModel('claude-cli:claude-opus-5-5'), { provider: 'claude-cli', id: 'claude-opus-5-5' })
  assert.equal(normModel('anthropic:claude-sonnet-5-5'), 'claude-cli:claude-sonnet-5-5')
  assert.equal(normModel('claude-haiku-5-5'), 'claude-cli:claude-haiku-5-5')
  assert.deepEqual(splitModel('claude-cli:claude-retired-9'), { provider: 'claude-cli', id: 'claude-retired-9' }, 'an id the list no longer holds is still passed as given')

  // metadata: the API's window where no table row knows the model; the family price; sane defaults for an unknown family
  assert.equal(capsOf('claude-cli:claude-nova-1').contextWindow, 300_000)
  assert.equal(capsOf('claude-cli:claude-opus-5-6').contextWindow, 1_000_000, 'the built-in family row still wins over the list')
  assert.equal(capsOf('claude-cli:claude-unlisted-1').contextWindow, 200_000)
  assert.deepEqual([priceOf('claude-cli:claude-opus-5-6')?.in, priceOf('claude-cli:claude-opus-5-6')?.out], [5, 25])
  assert.equal(priceOf('claude-cli:claude-nova-1'), undefined)
  assert.equal(describeModel('claude-cli', 'claude-unlisted-1-2')?.label, 'Claude Unlisted 1.2')
})

test('the list is cached on disk: a new process starts from it, and a failed fetch keeps it', async () => {
  const root = tmp()
  await refreshCatalog(ctxOf(root), { fetch: fakeApi([OPUS_55, OPUS_56]).f, auth: { apiKey: 'sk-secret-123' }, now: () => 1000 })
  const file = path.join(root, 'models-cache.json')
  assert.ok(!fs.readFileSync(file, 'utf8').includes('sk-secret-123'), 'the cache holds no credential')

  resetCatalog() // a restart
  assert.equal(catalogStatus().source, 'fallback')
  loadCatalog(root)
  assert.deepEqual(catalogStatus(), { source: 'api', at: 1000, cached: true, count: 2 })
  assert.equal(resolveClaudeAlias('opus'), 'claude-opus-5-6')

  const st = await refreshCatalog(ctxOf(root), { fetch: failing(500), auth: { apiKey: 'k' }, cli: async () => undefined, now: () => 2000 })
  assert.deepEqual(st, { source: 'api', at: 1000, cached: true, count: 2, error: 'The Models API answered HTTP 500.' })
  assert.deepEqual(claudeCatalog().map((m) => m.id), ['claude-opus-5-6', 'claude-opus-5-5'])
})

test('with no cache and a failed fetch the fallback list serves, with the reason', async () => {
  const st = await refreshCatalog(ctxOf(tmp()), { fetch: failing(401), auth: { apiKey: 'k' }, cli: async () => undefined, now: () => 1 })
  assert.deepEqual(st, { source: 'fallback', cached: false, count: FALLBACK_CLAUDE_MODELS.length, error: 'The Models API answered HTTP 401.' })
  assert.ok(claudePlanRows().some((m) => m.id === 'claude-cli:claude-opus-5-5'))
  // a damaged cache file is the same as none
  const root = tmp()
  fs.writeFileSync(path.join(root, 'models-cache.json'), '{"claude":{"models":[{"id":"../etc"}],"source":"api"}')
  resetCatalog(); loadCatalog(root)
  assert.equal(catalogStatus().source, 'fallback')
})

test('when the Models API cannot be used, what the Claude CLI lists is the list', async () => {
  // What Claude Code 2.1.352 listed on 2026-12-22 (ids only): nothing newer than Opus 5.5 and Sonnet 5.5, though claude-opus-5-6 ran on the same sign-in.
  const cli = ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-haiku-4-5-20251001', 'claude-opus-5', 'claude-mythos-5-2'].map((id) => ({ id }))
  const root = tmp()
  const st = await refreshCatalog(ctxOf(root), { fetch: failing(403), auth: { token: 't' }, cli: async () => [...cli, { id: 'bogus' } as never], now: () => 5 })
  assert.deepEqual(st, { source: 'cli', at: 5, cached: false, count: 10 })
  // The CLI's menu can trail a release, so the built-in list is added: families in order, newest first inside each.
  assert.deepEqual(claudeCatalog().map((m) => m.id), ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-haiku-4-5-20251001', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-mythos-5-2'])
  assert.equal(resolveClaudeAlias('opus'), 'claude-opus-5-6', 'not the CLI\'s Opus 5.5')
  assert.equal(describeModel('claude-cli', 'claude-fable-5-1')?.label, 'Claude Fable 5.1', 'no display name from the CLI: the label is built from the id')
  resetCatalog(); loadCatalog(root)
  assert.deepEqual(claudeCatalog().map((m) => m.id).slice(0, 4), ['claude-opus-5-6', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-6'], 'the cached list keeps its order')
  assert.deepEqual(await refreshCatalog(ctxOf(tmp()), { cli: async () => [], now: () => 6 }).then((s) => s.source), 'fallback', 'a CLI that lists nothing is not a list')
})

test('a fresh list is not fetched again for a few hours unless forced; concurrent refreshes share one fetch', async () => {
  const root = tmp()
  const api = fakeApi([OPUS_55], 10)
  let now = 1000
  const o = { fetch: api.f, auth: { apiKey: 'k' }, now: () => now }
  await Promise.all([refreshCatalog(ctxOf(root), o), refreshCatalog(ctxOf(root), o)])
  assert.equal(api.calls.length, 1)
  now += REFRESH_MS - 1
  await refreshCatalog(ctxOf(root), o)
  assert.equal(api.calls.length, 1)
  await refreshCatalog(ctxOf(root), { ...o, force: true })
  assert.equal(api.calls.length, 2, 'Refresh models fetches at once')
  now += REFRESH_MS
  await refreshCatalog(ctxOf(root), o)
  assert.equal(api.calls.length, 3)
})

test('a unit test never reaches the real network or the real CLI on its own', async () => {
  const st = await refreshCatalog(ctxOf(tmp()), { now: () => 1 })
  assert.equal(st.source, 'fallback')
})
