import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test, expect, shownChat } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'
import { devOn } from '../devMode'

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

test('picker chips, effort control and Model details stay inside their boxes', async ({ page, env, theme, size }) => {
  test.setTimeout(180_000) // the local model list is cached for 30s on the server
  // the stub is a local OpenAI-compatible endpoint (its models list is where the modalities come from)
  const put = await fetch(env.url + '/api/local-endpoint', { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ url: base }) })
  expect(put.ok).toBe(true)
  const hdr = { authorization: `Bearer ${env.token}` }
  await expect.poll(async () => (await (await fetch(env.url + '/api/providers/caps', { headers: hdr })).text()).includes('local:'), { timeout: 70_000, intervals: [2_000] }).toBe(true)
  // the picker first (Settings covers the composer): every row, chips beside the name
  await page.reload() // the providers list is read at boot: pick up the stub's models
  await devOn(page) // the model button is a Dev mode control in the composer
  await page.locator('.rail-bot').first().click()
  await expect(shownChat(page).box).toBeVisible()
  await expect(shownChat(page).in('.mp-trigger').first()).toBeEnabled() // the provider list has arrived
  await shownChat(page).box.click()
  await page.keyboard.press('ControlOrMeta+Shift+l') // the picker's own chord: at the smallest window the model button can shrink to nothing
  const card = page.locator('.mp-card')
  await expect(card).toBeVisible()
  await card.locator('.mp-route', { hasText: /local|this mac/i }).click()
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
  // Increase Contrast, then Reduce Transparency (the live state main reports is html.glass-solid)
  await page.emulateMedia({ contrast: 'more' })
  await card.screenshot({ path: shotPath('ma-3', `picker-contrast-${theme}-${size.width}.png`) })
  await page.emulateMedia({ contrast: 'no-preference' })
  await page.evaluate(() => document.documentElement.classList.add('glass-solid'))
  await card.screenshot({ path: shotPath('ma-3', `picker-solid-${theme}-${size.width}.png`) })
  await page.evaluate(() => document.documentElement.classList.remove('glass-solid'))
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page)

  // Model details: the long id and its seven tri-state selects
  await openSettingsPage(page, 'advanced/engines')
  await page.getByRole('button', { name: 'Edit model details' }).click()
  await expect.poll(async () => page.getByLabel('Model to describe').locator('option', { hasText: 'mystery-model' }).count()).toBeGreaterThan(0)
  await page.getByLabel('Model to describe').selectOption({ label: await page.getByLabel('Model to describe').locator('option', { hasText: 'a-very-long-model-name' }).first().innerText() })
  const details = page.locator('[data-setting="models.model-details"]')
  await details.scrollIntoViewIfNeeded()
  await page.screenshot({ path: shotPath('ma-3', `details-${theme}-${size.width}.png`) })
  const wide = await details.evaluate((el) => [...el.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > el.getBoundingClientRect().right + 1).map((e) => e.className || e.tagName).slice(0, 5))
  expect(wide, 'nothing in Model details spills past its card').toEqual([])
})
