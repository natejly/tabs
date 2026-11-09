import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Hands-free is always on (88f98196): no mode switch, and still no second "speech-to-speech" model.
test('hands-free is how the mic listens, not a second speech model', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  await expect(page.getByRole('slider', { name: 'Live voice speed' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Hands-free' })).toHaveCount(0)
  await expect(page.getByText('Speech-to-speech')).toHaveCount(0)
  await page.waitForFunction(() => window.desktop.voice.getSettings().then((s) => s.handsFree === 'always'))
})
