import { expect, test } from '../fixtures'

test('Cmd-B toggles icons and hidden, also across a reload while hidden; a wide rail comes back as icons', async ({ page }) => {
  const rail = page.locator('.rail')
  const width = async () => Math.round((await rail.boundingBox())!.width)
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '240')) // a dragged-wide rail
  await page.reload()
  await expect.poll(width).toBe(240)
  await page.locator('body').click({ position: { x: 5, y: 5 } }) // focus outside any editor
  await page.keyboard.press('Meta+b')
  await expect.poll(width).toBe(0)
  await page.reload()
  await expect.poll(width).toBe(0) // hidden survives a reload
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Meta+b')
  await expect.poll(width).toBeLessThan(150) // icons, never the wide rail
  expect(await width()).toBeGreaterThan(0)
})
