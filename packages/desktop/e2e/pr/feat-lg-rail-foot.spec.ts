import type { ElectronApplication, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { shotPath } from '../shot'
import { openWaiting } from '../waiting'

// LGR-7: the rail foot is exactly + (New Bot), Library, Settings, in glass and classic, on a short window too; the removed items have homes (palette door for the waiting list here; menu-bar items are covered by src/test/railFoot3.test.ts).

const resize = async (app: ElectronApplication, w: number, h: number) => {
  await app.evaluate(({ BrowserWindow }, [a, b]) => { BrowserWindow.getAllWindows().find((x) => !x.webContents.getURL().includes('#/quick'))!.setContentSize(a!, b!) }, [w, h])
}
const setGlass = (page: Page, on: boolean) => page.evaluate((v) => document.documentElement.classList.toggle('glass', v), on)

for (const [mode, glass] of [['glass', true], ['solid', false]] as const) {
  test(`the foot is exactly New Bot, Library and Settings (${mode}), the Bot list scrolls above it on a short window`, async ({ page, env }) => {
    await resize(env.app, 760, 480)
    await expect.poll(() => page.evaluate(() => innerHeight)).toBeLessThanOrEqual(482)
    await setGlass(page, glass)
    await expect(page.locator('.rail .rail-bot').first()).toBeVisible()
    const labels = await page.locator('.rail-nav button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))
    expect(labels).toEqual(['New Bot', 'Library', 'Settings'])
    await expect(page.locator('.rail-nav [data-testid="update-dot"]')).toHaveCount(0) // no update is ready in the harness
    for (const name of ['Search', 'Pull requests', 'Issues', 'Usage', 'Update', 'More']) await expect(page.locator('.rail').getByRole('button', { name, exact: true })).toHaveCount(0)
    await expect(page.locator('.rail-nav .rail-tile').first()).toHaveCSS('width', '44px')
    const sizes = await page.evaluate(() => {
      const list = document.querySelector('.rail-scroll')!, nav = document.querySelector('.rail-nav')!.getBoundingClientRect(), l = list.getBoundingClientRect()
      return { scrolls: list.scrollHeight > list.clientHeight, listAbove: l.bottom <= nav.top + 0.5, navInside: nav.bottom <= innerHeight + 0.5 }
    })
    expect(sizes).toEqual({ scrolls: true, listAbove: true, navInside: true })
    const rail = await page.locator('.rail').boundingBox()
    if (rail) await page.screenshot({ path: shotPath('lg-rail', `foot-${mode}-short-rail.png`), clip: { x: 0, y: 0, width: Math.min(rail.width + 40, 200), height: rail.y + rail.height } })
    // New Bot still opens the editor; the + works in both modes
    await page.getByRole('button', { name: 'New Bot', exact: true }).click()
    await expect(page.getByRole('dialog').first()).toBeVisible()
    await page.keyboard.press('Escape')
  })
}

test('the waiting list opens from the palette now that the rail has no bell', async ({ page }) => {
  await expect(page.locator('.rail .rail-bot').first()).toBeVisible()
  await openWaiting(page)
  await expect(page.getByRole('dialog', { name: 'Waiting for you' })).toBeVisible()
  await expect(page.getByText('Nothing is waiting for you.')).toBeVisible()
  await page.keyboard.press('Escape')
})
