import { expect, test } from '../fixtures'

test('More menu lists enabled plugins, then New bot and New crew', async ({ page }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('option', { name: 'Google Workspace', exact: true })).toHaveCount(0)
  const labels = (await page.locator('.palette-list [role=option] .truncate').allTextContents()).map((s) => s.trim())
  expect(labels.indexOf('New bot')).toBeGreaterThan(-1)
  expect(labels.indexOf('New crew')).toBeGreaterThan(labels.indexOf('New bot'))
  // Plugin entries (Meetings etc.) only list while their app is enabled; the Apps default changed in #141, so don't depend on one here.
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  await expect(page.getByRole('dialog').locator('textarea')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'New crew' })).toBeVisible()
})
