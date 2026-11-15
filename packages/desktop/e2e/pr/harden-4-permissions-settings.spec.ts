import { expect, test } from '../fixtures'

test('Plan stays on; the permission step left the composer (#865) so Shift+Tab no longer cycles it', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  const plan = page.locator('.composer-meta').getByRole('button', { name: 'Plan' })
  const step = page.locator('.composer-meta').getByLabel('Permissions')

  await plan.click()
  await expect(plan).toHaveAttribute('aria-pressed', 'true')
  await box.click()
  await box.press('Shift+Tab')
  await expect(step).toHaveCount(0) // the level lives in Settings > Approvals & privacy now
  await expect(plan).toHaveAttribute('aria-pressed', 'true')
})
