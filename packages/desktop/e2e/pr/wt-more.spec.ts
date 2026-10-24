import { expect, test } from '../fixtures'

test('More menu lists installed plugins, then New bot and New crew', async ({ page }) => {
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('option', { name: 'Meetings', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Google Workspace', exact: true })).toHaveCount(0)
  const labels = (await page.locator('.palette-list [role=option] .truncate').allTextContents()).map((s) => s.trim())
  expect(labels.at(-2)).toBe('New bot')
  expect(labels.at(-1)).toBe('New crew')
  expect(labels.indexOf('Meetings')).toBeLessThan(labels.indexOf('New bot'))

  await page.getByRole('option', { name: 'Meetings', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()

  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New bot', exact: true }).click()
  await expect(page.getByRole('dialog').locator('textarea')).toBeVisible()
  await page.keyboard.press('Escape')

  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('option', { name: 'New crew', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Name the crew' })).toBeVisible()
})
