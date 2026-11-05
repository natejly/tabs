import { test, expect } from '../fixtures'

test('morning note, quick checks and Memory are listed without Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const nav = page.locator('.set-nav')
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()
  await nav.getByRole('tab', { name: 'Routines', exact: true }).click()
  await expect(page.getByLabel('Morning note')).toBeVisible()
  await nav.getByRole('tab', { name: 'Models', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeVisible()
  await expect(page.getByLabel('Quick check model')).toBeVisible()

  await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
  await expect(page.getByRole('radiogroup', { name: 'Theme' })).toBeVisible()

  await page.getByRole('tab', { name: 'General', exact: true }).click()
  await page.getByRole('switch', { name: 'Dev mode' }).click()
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()
  await nav.getByRole('tab', { name: 'Routines', exact: true }).click()
  await expect(page.getByLabel('Morning note')).toBeVisible()
  await nav.getByRole('tab', { name: 'Models', exact: true }).click()
  await expect(page.getByLabel('Quick check model')).toBeVisible()
})
