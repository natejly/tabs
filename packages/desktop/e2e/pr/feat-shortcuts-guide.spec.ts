import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Setup's last step has a Shortcuts section (key caps + one line each) and "See all shortcuts"; Settings > Shortcuts lists the same registry in full.
const SHOTS = process.env.SHORTCUTS_SHOTS // optional: where to write screenshots
test.use({ keys: false })

test('setup shows the starter shortcuts as key caps; See all shortcuts opens the full list', async ({ page }) => {
  await openSettingsPage(page, 'General')
  await page.getByRole('button', { name: /Set up your Bot/ }).click()
  const sec = page.getByRole('region', { name: 'Shortcuts' })
  await expect(sec).toBeVisible()
  const caps = sec.locator('kbd.kbd')
  expect(await caps.count()).toBeGreaterThanOrEqual(8)
  await expect(caps.first()).toHaveText(/⌘|Ctrl/)
  await expect(sec.getByText('Open anything, or run a command')).toBeVisible()
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/setup-${test.info().project.name}.png` }) }
  await sec.getByRole('button', { name: 'See all shortcuts' }).click()
  const dlg = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
  await expect(dlg).toBeVisible()
  await expect(dlg.getByRole('heading', { name: 'Layout' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dlg).toHaveCount(0)
  await page.getByRole('button', { name: 'Skip setup' }).click()
})

test('Settings > Keybindings has one list, the one you can change', async ({ page }) => {
  await openSettingsPage(page, 'Keybindings')
  const row = page.locator('.settings-page').getByRole('button', { name: /New tab/ }).first()
  await expect(row).toHaveText(/⌘\s?[NT]|Ctrl\s?\+?\s?[NT]/)
  await expect(page.locator('.settings-page .cheat-row')).toHaveCount(0) // the read-only copy lives on the `?` sheet only
  if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: `${SHOTS}/settings-${test.info().project.name}.png` }) }
})
