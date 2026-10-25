import { expect, test } from '../fixtures'

test('New crew dialog creates a crew and ⌘I shows its members', async ({ page }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  const dlg = page.getByRole('dialog', { name: 'New crew' })
  await expect(dlg).toBeVisible()
  await dlg.getByRole('textbox', { name: 'Name' }).fill('Rowers')
  await dlg.getByRole('checkbox', { name: /Bot 01/ }).click()
  await dlg.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(dlg).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Crew Rowers' }).getByText('Crew · 1 Bot')).toBeVisible()

  const pane = page.locator('.right-pane')
  await expect(pane).toHaveCount(0)
  await page.keyboard.press('Meta+i')
  await expect(pane.getByRole('heading', { name: 'Members' })).toBeVisible()
  await expect(pane).toContainText('Bot 01')
  await page.keyboard.press('Meta+i')
  await expect(pane).toHaveCount(0)
})
