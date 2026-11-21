import { expect, test } from '../fixtures'

test('Plan first combines with the mode chip, and Shift+Tab does not cycle the mode', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  const box = page.locator('.composer textarea')
  const chip = page.locator('.composer-meta').getByRole('button', { name: /^Mode:/ })

  await chip.click()
  await page.getByRole('menuitemcheckbox', { name: /^Plan first/ }).click()
  await expect(chip).toHaveAccessibleName(/· Plan$/)
  const named = await chip.getAttribute('aria-label')
  await box.click()
  await box.press('Shift+Tab')
  await expect(chip).toHaveAttribute('aria-label', named!)
})
