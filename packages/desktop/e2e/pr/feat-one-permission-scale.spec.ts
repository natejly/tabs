import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('composer has no permission control; Plan remains its own toggle', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Bot 01', exact: true }).click()
  await expect(page.locator('.composer-meta').getByLabel('Permissions')).toHaveCount(0)
  const plan = page.locator('.composer-meta').getByRole('button', { name: 'Plan' })
  await plan.click()
  await expect(plan).toHaveAttribute('aria-pressed', 'true')
  await plan.click()
  await expect(plan).toHaveAttribute('aria-pressed', 'false')
})

test('Settings > Approvals & privacy: one 3-option level; per-area modes only in Dev mode', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.settings-page').first()).toBeVisible()
  await openSettingsPage(page, 'privacy')
  const level = page.getByRole('radiogroup', { name: 'Autonomy level' })
  await expect(level.getByRole('radio')).toHaveText(['Ask first', 'Review, then act', 'Act on its own'])
  await level.getByRole('radio', { name: 'Ask first' }).click()
  await expect(level.getByRole('radio', { name: 'Ask first' })).toHaveAttribute('aria-checked', 'true')
  await level.getByRole('radio', { name: 'Act on its own' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Turn on', exact: true }).click() // Act on its own asks first (#872)
  await expect(level.getByRole('radio', { name: 'Act on its own' })).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText('How each kind of action is handled')).toHaveCount(0)
})
