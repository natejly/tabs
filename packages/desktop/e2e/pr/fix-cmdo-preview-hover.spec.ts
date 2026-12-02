import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { currentLayout } from '../stage'

// Full (⌘O): the edge tab is a click toggle for the chat window. It never opens or closes by hover, a press outside leaves it up, its header drags it (kept on screen), Expand gives the chat the whole window, Close folds it back into the tab.
const SHOTS = '/tmp/claude-1001/cmdo'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }))

const drawer = (page: Page) => page.locator('.cs-chat.strip.drawer')
const win = (page: Page) => page.locator('.cs-chat.strip .cs-chat-in')
async function intoFull(page: Page) {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+o`)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  await page.waitForTimeout(800) // a late composer-focus request can float the chat: fold it
  if (await drawer(page).count()) { await page.getByTestId('chat-close').click(); await expect(drawer(page)).toHaveCount(0); await page.waitForTimeout(500) }
}

test('the edge tab toggles the chat; outside presses keep it; drag, Expand and Close', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const tab = page.getByTestId('chat-edge-tab')
  // Hover does nothing.
  await tab.hover(); await page.waitForTimeout(700)
  await expect(drawer(page)).toHaveCount(0)
  // Click opens; the tab stays; a second click closes.
  await tab.click()
  await expect(win(page)).toBeVisible()
  await expect(tab).toBeVisible()
  await expect(tab).toHaveAttribute('aria-pressed', 'true')
  await tab.click()
  await expect(drawer(page)).toHaveCount(0)
  await tab.click()
  await expect(win(page)).toBeVisible()
  await page.waitForTimeout(500)
  // Docked at the default right-side spot, with the tab still reachable beside it.
  const vw = await page.evaluate(() => innerWidth)
  const d0 = (await win(page).boundingBox())!, t0 = (await tab.boundingBox())!
  expect(d0.x + d0.width).toBeLessThanOrEqual(t0.x + 1)
  expect(d0.x + d0.width).toBeGreaterThan(vw - 120)
  // A press outside and the pointer wandering off leave it up.
  await page.mouse.click(200, 400)
  await page.mouse.move(300, 300); await page.waitForTimeout(800)
  await expect(drawer(page)).toHaveCount(1)
  // Drag by the header: it moves, and stays on screen when dragged past the window edge.
  const h = (await page.getByTestId('chat-drag').boundingBox())!
  await page.mouse.move(h.x + 40, h.y + 20); await page.mouse.down()
  await page.mouse.move(h.x - 160, h.y - 100, { steps: 8 }); await page.mouse.up()
  const d1 = (await win(page).boundingBox())!
  expect(Math.abs(d1.x - (d0.x - 200))).toBeLessThan(4)
  expect(d1.y).toBeLessThan(d0.y - 60)
  const h1 = (await page.getByTestId('chat-drag').boundingBox())!
  await page.mouse.move(h1.x + 40, h1.y + 20); await page.mouse.down()
  await page.mouse.move(-500, -500, { steps: 6 }); await page.mouse.up()
  const d2 = (await win(page).boundingBox())!
  expect(d2.x).toBeGreaterThanOrEqual(-1)
  expect(d2.y).toBeGreaterThanOrEqual(38) // below the rail, inside the Stage body
  await page.mouse.move(h1.x, h1.y)
  await page.screenshot({ path: `${SHOTS}/dragged.png` })
  // Close folds it away (the tab stays); reopening restores the dragged spot.
  await page.getByTestId('chat-close').click()
  await expect(drawer(page)).toHaveCount(0)
  await expect(tab).toBeVisible()
  await tab.click()
  await expect(win(page)).toBeVisible(); await page.waitForTimeout(400)
  const d3 = (await win(page).boundingBox())!
  expect(Math.abs(d3.x - d2.x)).toBeLessThan(2); expect(Math.abs(d3.y - d2.y)).toBeLessThan(2)
  await page.screenshot({ path: `${SHOTS}/reopened.png` })
  // Esc: with focus outside the window it stays; in the empty composer it closes; with text it does not.
  await page.locator('.top-rail').click({ position: { x: 5, y: 5 } }).catch(() => {})
  await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  await expect(drawer(page)).toHaveCount(1)
  const box = page.locator('.cs-chat-in textarea[aria-label="Message"]').first()
  await box.fill('draft'); await page.keyboard.press('Escape'); await page.waitForTimeout(300)
  await expect(drawer(page)).toHaveCount(1)
  await box.fill(''); await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
  // Expand: the chat gets the whole window.
  await tab.click(); await expect(win(page)).toBeVisible()
  await page.getByTestId('chat-full').click()
  await expect.poll(() => currentLayout(page)).toBe('hidden')
  await expect(page.locator('.cs-chat')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/expanded.png` })
})
