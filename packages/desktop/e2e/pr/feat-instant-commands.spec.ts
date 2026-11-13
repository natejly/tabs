import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Main-process voice input is disabled under BOATHOUSE_E2E, so this covers the Settings UI only.
test('Instant commands are off by default, and the search select names where words go', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Voice')
  const voice = page.getByRole('region', { name: 'Instant commands', exact: true })
  const sw = voice.getByRole('switch', { name: 'Instant commands' })
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await expect(voice.getByText('Your speech is turned into text on this Mac.')).toBeVisible()

  const select = voice.getByRole('combobox', { name: 'Search destination' })
  await expect(select).toHaveValue('off')
  await expect(voice.getByText('Nothing is sent to a search engine.')).toBeVisible()
  await select.selectOption({ label: 'DuckDuckGo' })
  await expect(voice.getByText(/sent to DuckDuckGo \(duckduckgo\.com\) in your default browser/)).toBeVisible()
  await expect(sw).toHaveAttribute('aria-checked', 'false')
  await select.selectOption({ label: 'Off' })
  await expect(voice.getByText('Nothing is sent to a search engine.')).toBeVisible()
})
