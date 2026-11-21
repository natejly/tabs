import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// BOATHOUSE_E2E=1: nothing registers and no helper spawns; this covers the setting and the exposed API only.
test('Dictate anywhere is off by default, persists through the dictation API, and exposes only three methods', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  const sw = page.getByRole('switch', { name: 'Dictate anywhere' })
  await expect(sw).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Press the shortcut to start, press it again to paste into the app in front.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open Accessibility settings' })).toBeVisible() // now in the Permissions this Mac needs block

  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  expect(await page.evaluate(() => window.desktop.dictation!.getSettings())).toEqual({ on: true, shortcut: 'Control+Option+D' })
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  await expect(page.getByRole('switch', { name: 'Dictate anywhere' })).toHaveAttribute('aria-checked', 'true')

  const bad = await page.evaluate(() => window.desktop.dictation!.setSettings({ shortcut: 'D' }))
  expect(bad.ok).toBe(false)
  const clash = await page.evaluate(() => window.desktop.dictation!.setSettings({ shortcut: 'Control+Option+Space' }))
  expect(clash.ok).toBe(false) // the push-to-talk fallback
  await page.evaluate(() => window.desktop.dictation!.setSettings({ on: false }))
  expect(await page.evaluate(() => Object.keys(window.desktop.dictation!).sort())).toEqual(['getSettings', 'openAccessibility', 'setSettings'])
})
