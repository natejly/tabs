import { expect, test } from '../fixtures'

// The Library rail scrolls; with more Bots than fit it squeezed the search input to a sliver.
test('Library search keeps its full height with a long Bot list', async ({ page }) => {
  await page.locator('.rail').getByRole('button', { name: 'Library', exact: true }).click()
  const input = page.getByRole('searchbox', { name: 'Search library' })
  await expect(input).toBeVisible()
  expect(await page.locator('.lib-rail').evaluate((e) => e.scrollHeight > e.clientHeight), 'the rail overflows (25 seeded Bots)').toBe(true)
  const b = (await input.boundingBox())!
  expect(b.height).toBeGreaterThanOrEqual(30)
  await page.screenshot({ path: '/Users/natejly/Desktop/personal-agent/qa-shots/vqa2-b/after-lib-search.png' })
})
