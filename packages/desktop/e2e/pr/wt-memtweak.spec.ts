import { test, expect } from '../fixtures'

const EVERYDAY = [
  ['General', 'Phone alerts, and more settings if you need them.'],
  ['Appearance', 'Light, dark, or the same as this computer.'],
  ['Apps', 'Accounts and features you can turn on.'],
  ['Devices', 'Pair a phone with this computer.'],
] as const

test('everyday settings lists four plain sections; Memory, Quick checks and Morning note stay in Tweaker mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const nav = page.locator('.set-nav')
  const tabs = nav.getByRole('tab')
  await expect(tabs).toHaveCount(EVERYDAY.length)
  for (let i = 0; i < EVERYDAY.length; i++) {
    const [label, hint] = EVERYDAY[i]!
    await expect(tabs.nth(i)).toHaveAttribute('aria-label', label)
    await expect(tabs.nth(i)).toContainText(hint)
  }
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toHaveCount(0)
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toHaveCount(0)
  await expect(page.getByLabel('Morning note')).toHaveCount(0)

  await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
  await expect(page.getByLabel('Theme')).toBeVisible()

  await page.getByRole('tab', { name: 'General', exact: true }).click()
  await page.getByRole('switch', { name: 'Tweaker mode' }).click()
  await expect(nav.getByRole('tab', { name: 'Memory', exact: true })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Quick checks' })).toBeVisible()
  await expect(page.getByLabel('Morning note')).toBeVisible()
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click()
  await expect(page.getByLabel('Theme')).toBeVisible()
})
