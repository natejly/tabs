import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'

/** NM-005 in the glass rail: the selected Bot keeps its tint while the window is key and goes grey when it is not. data-force-key pins the state without taking focus. */
const setKey = (page: Page, key: boolean) => page.evaluate((k) => { document.documentElement.dataset.forceKey = String(k) }, key)
const grey = (page: Page) => page.evaluate(() => {
  const d = document.body.appendChild(document.createElement('div'))
  d.style.background = 'var(--sel-bg-inactive)'
  const c = getComputedStyle(d).backgroundColor
  d.remove()
  return c
})

for (const glass of [true, false]) {
  test(`the selected Bot goes grey when the window is not key (${glass ? 'glass' : 'solid'})`, async ({ page }) => {
    await page.evaluate((on) => document.documentElement.classList.toggle('glass', on), glass)
    await setKey(page, true)
    await page.locator('.rail-tile.rail-bot').first().click()
    const tile = page.locator('.rail-tile.rail-bot.active').first()
    await page.mouse.move(400, 300)
    await expect(tile).not.toHaveCSS('background-color', await grey(page))
    await setKey(page, false)
    await expect(page.locator('html')).toHaveClass(/\binactive\b/)
    await expect(tile).toHaveCSS('background-color', await grey(page))
    await expect(tile).toHaveCSS('background-image', 'none')
    await setKey(page, true)
    await expect(tile).not.toHaveCSS('background-color', await grey(page))
  })
}
