import { expect, test } from '../fixtures'

test('files: a click opens the file full screen; X and Esc close it and the selection stays marked', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  await page.getByRole('radio', { name: 'Recent' }).click()
  await page.getByRole('button', { name: /notes\.md/ }).first().click()
  const full = page.getByRole('dialog', { name: 'Viewer' })
  await expect(full).toBeVisible()
  await expect(full.getByRole('button', { name: 'Close' })).toBeVisible()
  await full.getByRole('button', { name: 'Close' }).click()
  await expect(full).toHaveCount(0)
  await expect(page.locator('li.row.on')).toHaveCount(1)
  await page.getByRole('button', { name: /notes\.md/ }).first().click()
  await expect(full).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(full).toHaveCount(0)
  await expect(page.locator('li.row.on')).toHaveCount(1)
})
