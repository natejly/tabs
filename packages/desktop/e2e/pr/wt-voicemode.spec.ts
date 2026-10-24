import { test, expect } from '../fixtures'

test('hands-free mode: default follows the key, no key shows why, an explicit choice stays', async ({ page }) => {
  await page.evaluate(() => window.desktop.setAdvancedMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  const open = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await page.getByRole('tab', { name: 'General' }).click()
    return page.getByLabel('Hands-free mode')
  }
  const mode = await open()
  await expect(mode).toBeVisible()
  await expect(mode).toHaveValue('s2s')
  await expect(mode.locator('option', { hasText: 'Speech-to-speech' })).toBeEnabled()
  await expect(page.getByText('Lower latency, most natural. Needs an OpenAI key; audio is sent to OpenAI.')).toBeVisible()
  await expect(page.getByText('Can run more locally, and every step is visible as text. Higher latency.')).toBeVisible()
  await expect(page.getByText('Speech-to-speech needs an OpenAI key, so this uses Pipeline.')).toHaveCount(0)

  await page.route('**/api/voice', async (route) => {
    const res = await route.fetch()
    const j = await res.json()
    j.openaiVoices = []
    j.realtime = { available: false }
    if (j.transcriber) j.transcriber.openaiReady = false
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) })
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  const blocked = await open()
  await expect(blocked).toHaveValue('pipeline')
  await expect(blocked.locator('option', { hasText: 'Speech-to-speech' })).toBeDisabled()
  await expect(page.getByText('Speech-to-speech needs an OpenAI key, so this uses Pipeline.')).toBeVisible()

  await page.unroute('**/api/voice')
  await page.reload()
  await page.locator('.rail').waitFor()
  const again = await open()
  await expect(again).toHaveValue('s2s')
  await again.selectOption('pipeline')
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'pipeline'))
  await page.reload()
  await page.locator('.rail').waitFor()
  const pinned = await open()
  await expect(pinned).toHaveValue('pipeline')
  await pinned.selectOption('s2s')
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 's2s'))
  await expect(page.getByLabel('Hands-free mode')).toHaveValue('s2s')
})
