import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

/** A stub OpenAI-compatible endpoint: only /v1/models, which is all the settings UI needs. */
let stub: Server
let base = ''
test.beforeAll(async () => {
  stub = createServer((req, res) => {
    if (req.url === '/v1/models') return void res.end(JSON.stringify({ data: [{ id: 'chat-a', context_length: 64000 }, { id: 'chat-b' }, { id: 'text-embedding-z' }] }))
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}/v1`
})
test.afterAll(() => stub.close())

test('add a provider against a stub, see its models in the pickers, set a fallback, and remove it', async ({ page, env, theme, size }) => {
  const api = (method: string, path: string, body?: unknown) => fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  try {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('switch', { name: 'Dev mode' }).click()
    await openSettingsPage(page, 'Models')
    await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))

    await page.getByRole('button', { name: 'Add another provider', exact: true }).click()
    const form = page.getByRole('group', { name: 'Add another provider' })
    await form.getByLabel('Start from').selectOption('Groq') // a preset only fills the fields
    await expect(form.getByLabel('Name')).toHaveValue('Groq')
    await expect(form.getByLabel('Address')).toHaveValue('https://api.groq.com/openai/v1')
    await form.getByLabel('Address').fill('http://example.com/v1')
    await expect(form.getByText('not https')).toBeVisible()
    await form.getByLabel('Name').fill('Stub Lab')
    await form.getByLabel('Address').fill(base)
    await expect(form.getByText('not https')).toHaveCount(0) // localhost is fine
    await form.getByLabel('API key').fill('sk-stub-1234567890')
    await form.getByRole('button', { name: 'Test connection' }).click()
    await expect(form.getByRole('status')).toContainText('2 models found')
    await form.getByRole('button', { name: 'Add provider' }).click()

    const card = page.getByRole('group', { name: 'Stub Lab', exact: true })
    await expect(card).toBeVisible()
    await expect(card.getByText('Connected')).toBeVisible()
    await expect(card).toContainText('7890')
    await expect(card).not.toContainText('sk-stub')

    // look: the providers section with the saved card and an open, empty Add form
    await page.getByRole('button', { name: 'Add another provider', exact: true }).click()
    const providers = page.locator('section.sec[aria-label="Connect"]')
    await providers.scrollIntoViewIfNeeded()
    await providers.screenshot({ path: shotPath('any-provider', `providers-${theme}-${size.width}.png`) })
    await page.getByRole('group', { name: 'Add another provider' }).getByRole('button', { name: 'Cancel' }).click()

    // the default-model select (and every other model select) offers its models
    const dflt = page.getByRole('combobox', { name: 'Main model', exact: true }).first()
    await expect(dflt.locator('option', { hasText: 'chat-a' })).toBeAttached()
    await expect(dflt.locator('option', { hasText: 'chat-b' })).toBeAttached()
    await expect(dflt.locator('option', { hasText: 'text-embedding-z' })).toHaveCount(0)

    // fallback model: pick it, reload, still there
    await page.getByLabel('Backup model').selectOption('stub-lab:chat-b')
    await expect.poll(async () => ((await (await api('GET', '/api/settings')).json()) as { fallbackModel: string }).fallbackModel).toBe('stub-lab:chat-b')
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Models')
    await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
    await expect(page.getByLabel('Backup model')).toHaveValue('stub-lab:chat-b')

    // Dev mode: Model details (under Engines & plugins) shows what was detected and saves an override
    await openSettingsPage(page, 'advanced/engines')
    await page.getByRole('button', { name: 'Edit model details' }).click()
    await page.getByLabel('Model to describe').selectOption('stub-lab:chat-a')
    await expect(page.getByText('64,000 tokens (from the provider')).toBeVisible()
    await page.getByLabel('Context window (tokens)').fill('32000')
    await page.getByRole('button', { name: 'Save', exact: true }).last().click()
    await expect.poll(async () => ((await (await api('GET', '/api/settings')).json()) as { modelOverrides: Record<string, { contextWindow?: number }> }).modelOverrides['stub-lab:chat-a']?.contextWindow).toBe(32000)

    await page.locator('[data-setting="models.model-details"]').scrollIntoViewIfNeeded()
    await page.locator('[data-setting="models.model-details"]').screenshot({ path: shotPath('any-provider', `details-${theme}-${size.width}.png`) })
    await page.screenshot({ path: shotPath('any-provider', `models-${theme}-${size.width}.png`) })

    await openSettingsPage(page, 'Models')
    // removing a provider that is in use asks first and names what uses it
    await api('PATCH', `/api/agents/${env.throwaway}`, { model: 'stub-lab:chat-a' })
    await card.getByRole('button', { name: 'Remove' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Throwaway')
    await dialog.getByRole('button', { name: 'Remove' }).click()
    await expect(page.getByRole('group', { name: 'Stub Lab', exact: true })).toHaveCount(0)
    expect(((await (await api('GET', '/api/agents')).json()) as { id: string; model?: string }[]).find((a) => a.id === env.throwaway)?.model ?? '').toBe('')
    expect(((await (await api('GET', '/api/settings')).json()) as { fallbackModel: string }).fallbackModel).toBe('')
  } finally {
    await api('DELETE', '/api/providers/custom/stub-lab?confirm=1').catch(() => {})
    await api('PUT', '/api/settings', { modelOverrides: {}, fallbackModel: '' }).catch(() => {})
    await page.evaluate(() => (window as unknown as { desktop: { setDevMode(v: boolean): Promise<unknown> } }).desktop.setDevMode(false)).catch(() => {}) // the worker's page is shared: leave Dev mode off
  }
})
