import { expect, test } from '../fixtures'

// Simulates "no keys, no ChatGPT plan" at the API edge, then checks the hints and the Add API key button.
test('Settings > General says quick checks run locally without a key, and Add API key opens Models', async ({ page }) => {
  await page.route('**/api/providers', (r) => r.request().method() === 'GET' ? r.fulfill({ json: [] }) : r.continue())
  await page.route('**/api/chatgpt', (r) => r.fulfill({ json: { status: 'signed_out', sharing: false, usage: null, usageNote: '', manageUrl: '', planFallback: false } }))
  await page.route('**/api/voice', async (r) => {
    const res = await r.fetch()
    const j = await res.json()
    await r.fulfill({ json: { ...j, transcriber: { ...j.transcriber, openaiReady: false } } })
  })
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const hint = page.getByRole('status').filter({ hasText: 'quick checks' }).first()
  await expect(hint).toBeVisible()
  await hint.getByRole('button', { name: 'Add API key' }).click()
  await expect(page.getByRole('heading', { name: 'Providers' })).toBeVisible()
})
