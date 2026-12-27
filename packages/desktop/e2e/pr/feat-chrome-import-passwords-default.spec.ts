import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The owner's "Import from Chrome" sheet opens with every part ticked, passwords included. It is never run to completion: that would read Chrome and the Keychain.
// The per-Bot "Sensitive sites" control lives elsewhere and stays off; this sheet must not carry one.
test('import sheet opens with Passwords checked and no sensitive-sites option on', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'browser')
  const sec = page.getByRole('region', { name: 'Import from Chrome', exact: true })
  await sec.scrollIntoViewIfNeeded()
  await sec.getByRole('button', { name: 'Import from Chrome…' }).click()
  const sheet = page.getByRole('dialog', { name: 'Bring your Chrome into Tabs' })
  const weak = await page.evaluate(() => (window as any).desktop.chromeOwner.weakStorage()) // Linux with no system keyring: passwords start off there, with a warning
  await expect(sheet.getByRole('checkbox', { name: /Passwords/ })).toBeChecked({ checked: !weak })
  for (const n of [/Sign-ins \(cookies\)/, /Bookmarks/, /History/]) await expect(sheet.getByRole('checkbox', { name: n })).toBeChecked()
  // sensitive sites are a separate, off-by-default control: not part of this sheet, and nothing sensitive is checked
  await expect(sheet.getByRole('checkbox', { name: /sensitive/i })).toHaveCount(0)
  await expect(sheet).not.toContainText('Sensitive sites')
  await expect(sheet.getByRole('button', { name: 'Import' })).toBeEnabled()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(sheet).toHaveCount(0)
})
