import { expect, test } from '../fixtures'

// BOATHOUSE_E2E=1: nothing registers and no helper spawns; this covers the setting and the exposed API only.
test('Dictate anywhere is off by default, persists through the dictation API, and exposes only three methods', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Voice', exact: true }).click()
  const sw = page.getByRole('switch', { name: 'Dictate anywhere' })
  await expect(sw).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Your voice is transcribed on this Mac', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open Accessibility settings for Dictate anywhere' })).toBeVisible()

  await sw.click()
  await expect(sw).toHaveAttribute('aria-checked', 'true')
  expect(await page.evaluate(() => window.desktop.dictation!.getSettings())).toEqual({ on: true, shortcut: 'Control+Option+D' })
  await page.reload()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Voice', exact: true }).click()
  await expect(page.getByRole('switch', { name: 'Dictate anywhere' })).toHaveAttribute('aria-checked', 'true')

  const bad = await page.evaluate(() => window.desktop.dictation!.setSettings({ shortcut: 'D' }))
  expect(bad.ok).toBe(false)
  const clash = await page.evaluate(() => window.desktop.dictation!.setSettings({ shortcut: 'Control+Option+Space' }))
  expect(clash.ok).toBe(false) // the push-to-talk fallback
  await page.evaluate(() => window.desktop.dictation!.setSettings({ on: false }))
  expect(await page.evaluate(() => Object.keys(window.desktop.dictation!).sort())).toEqual(['getSettings', 'openAccessibility', 'setSettings'])
})
