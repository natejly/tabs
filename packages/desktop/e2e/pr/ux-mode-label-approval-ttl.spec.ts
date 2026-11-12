import { expect, test } from '../fixtures'

test('Normal mode shows an "Ask" label with the autonomy posture in its tooltip', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  const label = page.locator('.composer-meta .mode-label')
  await box.click()
  await expect(label).toHaveText('Auto') // new chats start in Auto
  await box.press('Shift+Tab')
  await expect(label).toHaveText('Plan')
  await box.press('Shift+Tab')
  await page.getByRole('dialog', { name: 'Skip permissions?' }).getByRole('button', { name: 'Turn on' }).click()
  await expect(label).toHaveText('Skip permissions')
  await box.press('Shift+Tab')
  await expect(label).toBeVisible()
  await expect(label).toHaveText('Ask')
  await expect(label).toHaveAttribute('title', /^Ask · Autonomy: .+Shift\+Tab/)
})
