import { expect, test } from '../fixtures'

test('Cmd-B hides and shows the sidebar, also across a reload while hidden; the rail comes back at its fixed width', async ({ page }) => {
  const rail = page.locator('.rail')
  const width = async () => Math.round((await rail.boundingBox())!.width)
  await page.evaluate(() => localStorage.setItem('boathouse.railWidth', '240')) // a width an older build saved: ignored, the rail is fixed
  await page.reload()
  await expect.poll(width).toBe(76)
  await page.locator('body').click({ position: { x: 5, y: 5 } }) // focus outside any editor
  await page.keyboard.press('Meta+b')
  await expect.poll(width).toBe(0)
  await page.reload()
  await expect.poll(width).toBe(0) // hidden survives a reload
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('Meta+b')
  await expect.poll(width).toBe(76) // Cmd-B only hides and shows (#1236, #1231): the rail comes back as it was
})
