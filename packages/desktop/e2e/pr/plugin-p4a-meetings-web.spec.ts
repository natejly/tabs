import { expect, test } from '../fixtures'

test('Meetings view renders from its new plugin module location', async ({ page }) => {
  test.setTimeout(120_000)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.locator('.palette input').fill('Meetings')
  await page.getByRole('option', { name: /^Meetings\b/ }).first().click() // the ⌘N box row's name carries its shortcut or verb hint
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  expect(errors).toEqual([])
})
