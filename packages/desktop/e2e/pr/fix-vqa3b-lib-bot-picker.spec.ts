import { test, expect } from '../fixtures'

const SHOT = process.env.SHOT_PREFIX ?? 'after'
// The Library's "Add to which Bot's library?" list shared the @mention popup's .bot-picker class: 320px wide (narrower than its search field), padded and clipped.
test('Library Bot picker: list is as wide as the search field and the selected ring is not clipped', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Library', exact: true }).click()
  await page.locator('.lib-upload').click()
  const dlg = page.getByRole('dialog')
  await expect(dlg).toBeVisible()
  await page.waitForTimeout(600)
  const search = (await dlg.getByRole('searchbox', { name: 'Search Bots' }).boundingBox())!
  const listEl = dlg.getByRole('listbox', { name: 'Bots' })
  const list = (await listEl.boundingBox())!
  expect(Math.abs(list.width - search.width), 'list width matches search field').toBeLessThanOrEqual(1)
  expect(Math.abs(list.x - search.x), 'list left edge matches search field').toBeLessThanOrEqual(1)
  const row = (await listEl.locator('.lib-row').first().boundingBox())!
  expect(row.x, 'selected row (ring) sits inside the list, not on its edge').toBeGreaterThan(list.x)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/vqa3-b/${SHOT}-lib-bot-picker.png` })
})
