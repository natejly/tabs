import { expect, test } from '../fixtures'

test('Codex app card shows its setup status line', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Apps', exact: true }).click()
  await page.getByRole('button', { name: /Codex/ }).first().click()
  const hint = page.getByRole('status').filter({ hasText: /^(Not installed|Installed · )/ })
  await expect(hint).toBeVisible()
})
