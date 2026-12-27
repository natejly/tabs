import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { showChat } from '../stage'
import { shotPath } from '../shot'

// What Linux does its own way. Nothing here installs a service, downloads a model or reads a real browser.
test.skip(process.platform !== 'linux', 'Linux only')

test('a boathouse:// link from a second launch lands in the composer', async ({ env, page }) => {
  await showChat(page)
  await env.app.evaluate(({ app }) => { (app.emit as (...a: unknown[]) => void)('second-instance', {}, ['/opt/Tabs/tabs', 'boathouse://draft?text=hello%20from%20a%20link'], '/') })
  await expect(page.locator('textarea, [contenteditable="true"]').filter({ hasText: 'hello from a link' }).first()).toBeVisible()
})

test('Settings says how things work on Linux: import, background service, local speech', async ({ page }) => {
  await openSettingsPage(page, 'Browser')
  const browser = page.getByRole('region', { name: 'Import from Chrome', exact: true })
  await browser.getByRole('button', { name: /^Import from Chrome…|^Import again/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Bring your Chrome into Tabs' })
  await expect(sheet).toContainText('keyring')
  await expect(sheet).not.toContainText('Keychain')
  await page.screenshot({ path: shotPath('linux-parity-import.png') })
  await sheet.getByRole('button', { name: 'Cancel' }).click()

  await openSettingsPage(page, 'General')
  // the background service is offered and off; never clicked (it would install a unit on this account)
  const service = page.getByRole('switch', { name: 'Keep running after quit' })
  await service.scrollIntoViewIfNeeded()
  await expect(service).toBeVisible()
  await expect(service).toHaveAttribute('aria-checked', 'false')
  await page.screenshot({ path: shotPath('linux-parity-service.png') })

  await openSettingsPage(page, 'voice')
  const install = page.getByRole('button', { name: 'Install', exact: true })
  await install.scrollIntoViewIfNeeded()
  await expect(install).toBeVisible()
  await expect(page.locator('.settings-page')).not.toContainText('Homebrew')
  await page.screenshot({ path: shotPath('linux-parity-voice.png') })
})
