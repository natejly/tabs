import { expect, test } from '../fixtures'

test('Meetings view renders from its new plugin module location', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.locator('.palette input').fill('Meetings')
  await page.getByRole('option', { name: 'Meetings', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  expect(errors).toEqual([])
})
