import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, stubApi, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The Claude model list comes from the provider at runtime. The fake provider reads the Models API answer from a file in the data root
// (providers/modelcatalog.ts FAKE_FILE), so this drives the real parse, paging, cache and picker path with no network.
type Env = { url: string; token: string; root: string }
type Info = { id: string; label: string; hint?: string; pays?: string }
type Provider = { id: string; connected: boolean; models: Info[]; unavailable?: Info[] }
const call = async (env: Env, method: string, path: string): Promise<any> => (await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}` } })).json()
const fakeFile = (env: Env) => join(env.root, 'data', 'fake-models.json')
const row = (id: string, name: string, created: string) => ({ type: 'model', id, display_name: name, created_at: created, max_input_tokens: 1_000_000, max_tokens: 128_000 })
// Two pages, oldest first, with a model this build has never heard of.
const PAGES = {
  pages: [
    { data: [row('claude-haiku-5-5', 'Claude Haiku 5.5', '2026-08-01T00:00:00Z'), row('claude-opus-5-5', 'Claude Opus 5.5', '2026-09-01T00:00:00Z')], has_more: true, last_id: 'claude-opus-5-5' },
    { data: [row('claude-sonnet-5-5', 'Claude Sonnet 5.5', '2026-10-01T00:00:00Z'), row('claude-opus-5-7', 'Claude Opus 5.7', '2026-12-15T00:00:00Z')], has_more: false, last_id: 'claude-opus-5-7' },
  ],
}
const claudeRows = async (env: Env): Promise<Info[]> => {
  const p = (await call(env, 'GET', '/api/providers') as Provider[]).find((x) => x.id === 'claude-cli')!
  return [...p.models, ...(p.unavailable ?? [])]
}

// The built-in list as a Models API answer (same order): what the server is put back on after each test, since it keeps its list for the worker's life.
const BUILT_IN = ['claude-opus-5-6:Claude Opus 5.6', 'claude-sonnet-5-6:Claude Sonnet 5.6', 'claude-haiku-5-5:Claude Haiku 5.5', 'claude-fable-5-2:Claude Fable 5.2', 'claude-opus-5-5:Claude Opus 5.5', 'claude-sonnet-5-5:Claude Sonnet 5.5']
test.afterEach(async ({ env }) => {
  rmSync(join(env.root, 'data', 'models-cache.json'), { force: true })
  writeFileSync(fakeFile(env), JSON.stringify({ pages: [{ data: BUILT_IN.map((x, i) => row(x.split(':')[0]!, x.split(':')[1]!, `2026-11-${String(28 - i).padStart(2, '0')}T00:00:00Z`)), has_more: false }] }))
  await call(env, 'POST', '/api/providers/models/refresh')
  rmSync(fakeFile(env), { force: true })
  rmSync(join(env.root, 'data', 'models-cache.json'), { force: true })
})

test('Refresh models fetches the list: a model the build never named shows in the picker, newest first, and "opus" follows it', async ({ page, env }) => {
  // The harness has no signed-in claude CLI, so the Claude plan's own rows (from the server) are shown as connected at the API edge.
  await stubApi(page, /^\/api\/providers$/, async ({ method }) => {
    if (method !== 'GET') return undefined
    const list = await call(env, 'GET', '/api/providers') as Provider[]
    return { json: list.map((p) => (p.id === 'claude-cli' ? { ...p, connected: true, models: [...p.models, ...(p.unavailable ?? [])].map(({ id, label, hint }) => ({ id, label, ...(hint ? { hint } : {}), pays: 'plan' })), unavailable: [] } : p)) }
  })

  await page.reload(); await page.locator('.rail').waitFor() // the stub is installed at load
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  const main = page.getByRole('combobox', { name: 'Main model', exact: true }).first()
  const option = (id: string) => main.locator(`option[value="claude-cli:${id}"]`)
  await expect(option('claude-opus-5-6')).toHaveText(/^Claude Opus 5\.6/) // the built-in list is current
  await expect(option('claude-opus-5-7')).toHaveCount(0) // not before the list is fetched

  writeFileSync(fakeFile(env), JSON.stringify(PAGES)) // only now: the server's own refresh soon after start must not find it first

  await page.getByRole('button', { name: 'Refresh models', exact: true }).click()
  await expect(page.getByText(/4 Claude models, listed by Anthropic\. Updated /)).toBeVisible()
  await expect(option('claude-opus-5-7')).toHaveText(/^Claude Opus 5\.7/)
  await expect(option('opus')).toHaveText(/^Newest Opus/)
  const values = await main.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value).filter((v) => /^claude-cli:claude-/.test(v)))
  expect(values).toEqual(['claude-cli:claude-opus-5-7', 'claude-cli:claude-sonnet-5-5', 'claude-cli:claude-opus-5-5', 'claude-cli:claude-haiku-5-5']) // newest first by created_at, both pages

  // The server's own answer: the provider's display name, and the alias row that names what it runs now.
  const rows = await claudeRows(env)
  expect(rows.find((m) => m.id === 'claude-cli:claude-opus-5-7')?.label).toBe('Claude Opus 5.7')
  expect(rows.find((m) => m.id === 'claude-cli:opus')?.hint).toBe('Now Opus 5.7')
  expect(await call(env, 'GET', '/api/providers/models')).toMatchObject({ source: 'api', cached: false, count: 4 })
  const caps = await call(env, 'GET', `/api/providers/caps?model=${encodeURIComponent('claude-cli:opus')}`)
  expect(caps.contextWindow).toBe(1_000_000)

  // A saved id keeps working, and the new one can be saved.
  await main.selectOption('claude-cli:claude-opus-5-7')
  await expect.poll(async () => (await call(env, 'GET', '/api/settings')).model).toBe('claude-cli:claude-opus-5-7')
  await main.selectOption('claude-cli:claude-opus-5-5')
  await expect.poll(async () => (await call(env, 'GET', '/api/settings')).model).toBe('claude-cli:claude-opus-5-5')
})

test('a refresh that fails keeps the last list and says why', async ({ page, env }) => {
  writeFileSync(fakeFile(env), JSON.stringify(PAGES))
  expect(await call(env, 'POST', '/api/providers/models/refresh')).toMatchObject({ source: 'api', count: 4 })
  writeFileSync(fakeFile(env), JSON.stringify({ pages: [{ data: [], has_more: false }] })) // the provider answers with nothing

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  await page.getByRole('button', { name: 'Refresh models', exact: true }).click()
  await expect(page.getByText(/The last refresh did not work: The Models API listed no models\./)).toBeVisible()
  expect((await claudeRows(env)).some((m) => m.id === 'claude-cli:claude-opus-5-7')).toBe(true)
  expect(await call(env, 'GET', '/api/providers/models')).toMatchObject({ source: 'api', cached: true, count: 4 })
})
