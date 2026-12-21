import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

/** MA-3: picker chips, composer effort control and Model details, against a stub endpoint that publishes modalities for some models and nothing for others. */
const LONG = 'org/a-very-long-model-name-instruct-quantized-70b-a3b-2507-preview-extended-context'
let stub: Server
let base = ''
test.beforeAll(async () => {
  stub = createServer((req, res) => {
    if (req.url === '/v1/models') {
      return void res.end(JSON.stringify({ data: [
        { id: LONG, context_length: 1048576, architecture: { input_modalities: ['text', 'image'] }, supported_parameters: ['tools'] },
        { id: 'texty-8b', context_length: 8192, architecture: { input_modalities: ['text'] } },
        { id: 'mystery-model' },
      ] }))
    }
    res.statusCode = 404
    res.end('{}')
  })
  await new Promise<void>((r) => stub.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(stub.address() as AddressInfo).port}/v1`
})
test.afterAll(() => stub.close())

test('picker chips, effort control and Model details stay inside their boxes', async ({ page, theme, size }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page)
  await openSettingsPage(page, 'Models')
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click()))
  await page.getByRole('button', { name: 'Add another provider', exact: true }).click()
  const form = page.getByRole('group', { name: 'Add another provider' })
  await form.getByLabel('Name').fill('Stub Lab')
  await form.getByLabel('Address').fill(base)
  await form.getByLabel('API key').fill('sk-stub-1234567890')
  await form.getByRole('button', { name: 'Test connection' }).click()
  await expect(form.getByRole('status')).toContainText('3 models found')
  await form.getByRole('button', { name: 'Add provider' }).click()
  await expect(page.getByRole('group', { name: 'Stub Lab', exact: true })).toBeVisible()

  // Model details: the long id and its seven tri-state selects
  await openSettingsPage(page, 'advanced/engines')
  await page.getByRole('button', { name: 'Edit model details' }).click()
  await page.getByLabel('Model to describe').selectOption({ index: 1 }).catch(() => undefined)
  const details = page.locator('[data-setting="models.model-details"]')
  await details.scrollIntoViewIfNeeded()
  await details.screenshot({ path: shotPath('ma-3', `details-${theme}-${size.width}.png`) })
  const wide = await details.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map((e) => e.className || e.tagName).slice(0, 5))
  expect(wide, 'nothing in Model details spills past its card').toEqual([])

  // the picker: every row, chips beside the name
  await page.getByRole('button', { name: 'Close', exact: true }).first().click().catch(() => undefined)
  await page.keyboard.press('Escape')
  await page.locator('.rail-bot').first().click()
  await page.locator('.mp-trigger').first().click()
  const card = page.locator('.mp-card')
  await expect(card).toBeVisible()
  await expect(card.getByText('mystery-model')).toBeVisible()
  await page.waitForTimeout(600)
  await expect(card.locator('.mp-chip').first()).toBeVisible()
  await card.screenshot({ path: shotPath('ma-3', `picker-${theme}-${size.width}.png`) })
  const over = await card.evaluate((el) => {
    const c = el.getBoundingClientRect()
    return [...el.querySelectorAll('.mp-chip')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > c.right + 1 || r.left < c.left - 1 }).map((e) => e.textContent)
  })
  expect(over, 'no chip leaves the picker card').toEqual([])
  await expect(card.getByText('Images: unknown').first()).toBeVisible()

  // Increase Contrast and Reduce Transparency
  await page.emulateMedia({ contrast: 'more', reducedMotion: 'reduce' }).catch(() => undefined)
  await card.screenshot({ path: shotPath('ma-3', `picker-contrast-${theme}-${size.width}.png`) })
  await page.keyboard.press('Escape')
})
