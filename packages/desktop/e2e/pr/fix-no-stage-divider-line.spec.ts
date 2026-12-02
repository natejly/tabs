import { expect, test } from '../fixtures'

// Split: no 1px line between the chat and the Stage, on either side; the divider still shows on hover.
test('no line between chat and Stage', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no Split')
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press('ControlOrMeta+i')
  const stage = page.locator('.stage:not(.off)')
  await expect(stage).toBeVisible()
  const widths = await stage.evaluate((el) => { const c = getComputedStyle(el); return [c.borderLeftWidth, c.borderRightWidth] })
  expect(widths).toEqual(['0px', '0px'])
  await expect(page.locator('.stage-divider')).toHaveCount(1) // the resize handle is still there
  await page.keyboard.press('ControlOrMeta+u')
})
