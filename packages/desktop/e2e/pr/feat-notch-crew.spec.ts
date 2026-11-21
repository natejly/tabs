import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

declare global { interface Window { desktop: { notch: { getSettings(): Promise<{ on: boolean }> } } } }

test('the notch switch is plain mode, off by default, and the choice persists', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  const row = page.locator('[data-setting="voice.notch"]')
  await expect(row).toBeVisible() // Dev mode is off in this run
  await expect(row.getByText("Little rowers on the built-in display's notch show who is working, who needs you and who just finished.")).toBeVisible()
  const sw = row.getByRole('switch', { name: 'Show Bots in the notch' })
  await expect(sw).not.toBeChecked() // off by default
  expect((await page.evaluate(() => window.desktop.notch.getSettings())).on).toBe(false)

  await sw.click()
  await expect(sw).toBeChecked()
  expect((await page.evaluate(() => window.desktop.notch.getSettings())).on).toBe(true)
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  await expect(page.locator('[data-setting="voice.notch"]').getByRole('switch', { name: 'Show Bots in the notch' })).toBeChecked()

  await page.locator('[data-setting="voice.notch"]').getByRole('switch', { name: 'Show Bots in the notch' }).click() // leave it off
  await expect(page.locator('[data-setting="voice.notch"]').getByRole('switch', { name: 'Show Bots in the notch' })).not.toBeChecked()
  expect((await page.evaluate(() => window.desktop.notch.getSettings())).on).toBe(false)
})
