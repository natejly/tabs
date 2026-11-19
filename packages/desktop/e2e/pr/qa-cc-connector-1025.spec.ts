import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Codex app card shows its setup status line', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('button', { name: /Codex/ }).first().click()
  const hint = page.getByRole('status').filter({ hasText: /^(Not installed|Installed · )/ })
  await expect(hint).toBeVisible()
})
