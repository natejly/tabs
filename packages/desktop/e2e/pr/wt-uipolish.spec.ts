import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Lucide sliders-horizontal, drawn in the app's 16px stroke set. */
const SETTINGS = 'M2.5 4h3.7M9.8 4h3.7M8 2.5v3M2.5 8h5.7M11.8 8h1.7M10 6.5v3M2.5 12h1.2M7.3 12h6.2M5.5 10.5v3'

test('settings uses sliders, and Cursor sits with the other apps', async ({ page }) => {
  const gear = page.getByRole('button', { name: 'Settings', exact: true })
  await expect(gear.locator('path')).toHaveAttribute('d', SETTINGS)
  await gear.click()
  await expect(page.getByRole('tab', { name: 'General' }).locator('path')).toHaveAttribute('d', SETTINGS)
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await openSettingsPage(page, 'Apps')
  const apps = page.getByRole('region', { name: 'Apps', exact: true })
  const plugins = page.getByRole('region', { name: 'Plugins', exact: true })
  const card = apps.getByRole('button', { name: /^Cursor/ })
  await expect(card).toBeVisible()
  await expect(plugins.getByRole('button', { name: /^Cursor/ })).toHaveCount(0)
  await card.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Cursor' })).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Cursor on for the whole app' })).toBeVisible()
})
