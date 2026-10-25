import { test, expect } from '../fixtures'

test('hands-free is how the mic listens, not a second speech model', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'General' }).click()
  const mode = page.getByRole('switch', { name: 'Hands-free' })
  await expect(mode).toBeVisible()
  await expect(page.getByText('Speech-to-speech')).toHaveCount(0)
  await mode.click()
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'ptt'))
  await mode.click()
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'always'))
})
