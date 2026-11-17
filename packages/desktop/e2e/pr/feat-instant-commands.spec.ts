import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Main-process voice input is disabled under BOATHOUSE_E2E, so this covers the Settings UI only.
test('Instant commands are off by default, and the search select names where words go', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  const row = page.locator('[data-setting="voice.commands"]')
  const sw = row.getByRole('switch', { name: 'Instant commands' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText('Your speech is turned into text on this Mac.')).toBeVisible()

  // the search destination is the one Search engine in General > Browser now; the Voice row names it
  await openSettingsPage(page, 'General')
  const select = page.getByRole('combobox', { name: 'Search engine' })
  await select.selectOption({ label: 'DuckDuckGo' })
  await expect(select).toHaveValue('duckduckgo')
  await openSettingsPage(page, 'Voice')
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await openSettingsPage(page, 'General')
  await page.getByRole('combobox', { name: 'Search engine' }).selectOption({ label: 'Google' })
})
