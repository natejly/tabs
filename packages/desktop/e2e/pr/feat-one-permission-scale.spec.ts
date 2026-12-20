import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('composer has one mode chip; Plan first is a checkable item in its menu', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await expect(page.locator(`${SHOWN_CHAT} .composer-meta`).getByLabel('Permissions')).toHaveCount(0)
  const chip = page.locator(`${SHOWN_CHAT} .composer-meta`).getByRole('button', { name: /^Mode:/ })
  await chip.click()
  const plan = page.getByRole('menuitemcheckbox', { name: /^Plan first/ })
  await plan.click()
  await chip.click()
  await expect(plan).toHaveAttribute('aria-checked', 'true')
  await plan.click()
  await chip.click()
  await expect(plan).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
})

test('Settings > Approvals & privacy: one 3-option level; per-area modes only in Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settings-page').first()).toBeVisible()
  await openSettingsPage(page, 'privacy')
  const level = page.getByRole('radiogroup', { name: 'Autonomy level' })
  await expect(level.getByRole('radio')).toHaveText(['Ask first', 'Auto (review, then act)', 'Act on its own'])
  await level.getByRole('radio', { name: 'Ask first' }).click()
  await expect(level.getByRole('radio', { name: 'Ask first' })).toHaveAttribute('aria-checked', 'true')
  await level.getByRole('radio', { name: 'Act on its own' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click() // Act on its own asks first (#872)
  await expect(level.getByRole('radio', { name: 'Act on its own' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('How each kind of action is handled')).toHaveCount(0)
})
