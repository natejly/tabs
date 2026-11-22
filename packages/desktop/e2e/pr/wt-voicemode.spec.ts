import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// 88f98196: hands-free is always on, so Settings has no Hands-free switch and old 'ptt' values are ignored.
test('hands-free is always on: no mode switch in Settings, setting stays always', async ({ page }) => {
  await page.evaluate(() => window.desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  await expect(page.getByRole('slider', { name: 'Live voice speed' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Hands-free' })).toHaveCount(0)
  await expect(page.getByText('Speech-to-speech')).toHaveCount(0)
  await page.evaluate(() => window.desktop.voice.setSettings({ handsFree: 'ptt' }))
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'always'))
})
