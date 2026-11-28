import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

declare global { interface Window { desktop: { notch: { getSettings(): Promise<{ on: boolean }> } } } }

test('the notch switch is plain mode, off by default, and the choice persists', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  const row = page.locator('[data-setting="general.notch"]')
  await expect(row).toBeVisible() // Dev mode is off in this run
  await expect(row.getByText("A small pill at the top of your screen shows who is working and who needs you.")).toBeVisible()
  const sw = row.getByRole('switch', { name: 'Show Bots in the menu bar' })
  await expect(sw).not.toBeChecked() // off by default
  expect((await page.evaluate(() => window.desktop.notch.getSettings())).on).toBe(false)

  await sw.click()
  await expect(sw).toBeChecked()
  expect((await page.evaluate(() => window.desktop.notch.getSettings())).on).toBe(true)
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Appearance')
  await expect(page.locator('[data-setting="general.notch"]').getByRole('switch', { name: 'Show Bots in the menu bar' })).toBeChecked()

  await page.locator('[data-setting="general.notch"]').getByRole('switch', { name: 'Show Bots in the menu bar' }).click() // leave it off
  await expect(page.locator('[data-setting="general.notch"]').getByRole('switch', { name: 'Show Bots in the menu bar' })).not.toBeChecked()
  expect((await page.evaluate(() => window.desktop.notch.getSettings())).on).toBe(false)
})
