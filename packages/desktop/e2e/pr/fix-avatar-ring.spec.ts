import { expect, test } from '../fixtures'

test('crew rail tile: no tinted ring, grey avatar fills the tile', async ({ page }) => {
  const tile = page.locator('.rail-folder').first()
  await expect(tile).toBeVisible()
  await tile.click()
  if (process.env.SHOT) await tile.locator('..').screenshot({ path: process.env.SHOT })
  const bg = await tile.evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(bg === 'transparent' || bg === 'rgba(0, 0, 0, 0)').toBe(true)
  const ava = tile.locator('.crew-ava')
  const box = (await ava.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
})
