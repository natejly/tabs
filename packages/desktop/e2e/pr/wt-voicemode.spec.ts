import { test, expect } from '../fixtures'

test('hands-free mode picks always listening or push to talk', async ({ page }) => {
  await page.evaluate(() => window.desktop.setAdvancedMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'General' }).click()
  const mode = page.getByLabel('Hands-free mode')
  await expect(mode).toHaveValue('always')
  await expect(page.getByText('Speech-to-speech')).toHaveCount(0)
  await mode.selectOption('ptt')
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'ptt'))
})
