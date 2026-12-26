import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('meeting cards, the background model and Memory are listed without Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const nav = page.locator('.set-nav')
  await expect(nav.getByRole('tab', { name: 'Memory & files', exact: true })).toHaveCount(0) // Memory is on each Bot now
  await openSettingsPage(page, 'Models')
  await expect(page.getByRole('combobox', { name: 'Background model', exact: true })).toBeVisible() // on the Models page since #930; quick checks run on it; no separate switch or picker any more
  await expect(page.getByLabel('Quick check model')).toHaveCount(0)

  await openSettingsPage(page, 'General') // Appearance is the Look and feel card on General
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()
  await openSettingsPage(page, 'General') // Dev mode is on Advanced
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(nav.getByRole('tab', { name: 'Memory & files', exact: true })).toHaveCount(0)
  await openSettingsPage(page, 'Engines & plugins') // the meeting cards are in the Meetings app detail, a built-in feature
  await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: /Meetings/ }).click()
  await expect(page.getByRole('region', { name: 'Before meetings', exact: true })).toBeVisible()
  await page.locator('.back').first().click()
  await openSettingsPage(page, 'Models')
  await expect(page.getByRole('combobox', { name: 'Background model', exact: true })).toBeVisible()
})
