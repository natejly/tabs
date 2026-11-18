import { expect, test } from '../fixtures'

test('Cmd-B restores the rail width it had, also across a reload while collapsed', async ({ page }) => {
  const rail = page.locator('.rail')
  const width = async () => Math.round((await rail.boundingBox())!.width)
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '240')) // not the 264 default
  await page.reload()
  await expect.poll(width).toBe(240)
  await page.locator('body').click({ position: { x: 5, y: 5 } }) // focus outside any editor
  await page.keyboard.press('Meta+b')
  await expect.poll(width).toBeLessThan(150)
  await page.keyboard.press('Meta+b') // icons -> hidden -> wide
  await expect.poll(width).toBe(0)
  await page.keyboard.press('Meta+b')
  await expect.poll(width).toBe(240)
  await page.keyboard.press('Meta+b') // collapse, reload, expand
  await expect.poll(width).toBeLessThan(150)
  await page.reload()
  await expect.poll(width).toBeLessThan(150)
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Meta+b'); await page.keyboard.press('Meta+b') // icons -> hidden -> wide
  await expect.poll(width).toBe(240)
})
