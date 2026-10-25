import { test, expect } from '../fixtures'

test('hands-free mode picks always listening or push to talk', async ({ page }) => {
  await page.evaluate(() => window.desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'General' }).click()
  const mode = page.getByRole('switch', { name: 'Hands-free' })
  await expect(mode).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('Speech-to-speech')).toHaveCount(0)
  await mode.click()
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'ptt'))
})
