import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Session terminal defaults to Live in Settings', async ({ page }) => {
  await page.evaluate((v) => (window as unknown as { desktop: { setDevMode(on: boolean): Promise<void> } }).desktop.setDevMode(v), true)
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Claude Code/ }).click()
  const sel = page.getByRole('combobox', { name: 'Session terminal' })
  await expect(sel).toBeVisible()
  await expect(sel).toHaveValue('live')
})

test('switching from Computer to another tab while Screen is shown works', async ({ page, env }) => {
  await page.keyboard.press('ControlOrMeta+Shift+t') // the Screen view is Dev mode only
  await expect(page.getByText('Dev mode on')).toBeVisible()
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  await page.getByRole('tab', { name: 'Computer' }).click()
  const view = page.getByTestId('computer-view')
  await view.getByRole('button', { name: 'Screen' }).click()
  await expect(view.getByRole('button', { name: 'Screen' })).toHaveAttribute('aria-pressed', 'true')
  // switching to Library tab must work even with screen view open
  await page.getByRole('tab', { name: 'Library' }).click()
  await expect(page.getByRole('tab', { name: 'Library' })).toHaveAttribute('aria-selected', 'true')
  // Computer content is gone
  await expect(page.getByTestId('computer-view')).toHaveCount(0)
})
