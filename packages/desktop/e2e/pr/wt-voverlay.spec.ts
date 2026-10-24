import { test, expect } from '../fixtures'

test('hands-free is how the mic listens, not a second speech model', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'General' }).click()
  const mode = page.getByLabel('Hands-free mode')
  await expect(mode).toBeVisible()
  await expect(mode.locator('option')).toHaveText(['Always listening', 'Push to talk'])
  await expect(page.getByText('Speech-to-speech')).toHaveCount(0)
  await mode.selectOption('ptt')
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'ptt'))
  await mode.selectOption('always')
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'always'))
})
