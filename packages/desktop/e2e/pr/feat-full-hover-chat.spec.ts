import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { currentLayout } from '../stage'

// Full layout: hovering the Bot tab (or the rail's Bot chip) brings out the chat like ⌘L, after an intent delay; it folds back after the pointer leaves, unless touched (then Esc or a press outside). ⌘U/⌘I/⌘O only switch, never toggle.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/full-hover-chat'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
test.beforeAll(() => mkdirSync(SHOTS, { recursive: true }))

const drawer = (page: Page) => page.locator('.cs-chat.strip.drawer')
async function intoFull(page: Page) {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+o`)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  await page.waitForTimeout(800) // a composer-focus request from picking the Bot can land late and float the chat: fold it, and let the quiet period after a close pass
  if (await drawer(page).count()) { await page.keyboard.press('Escape'); await expect(drawer(page)).toHaveCount(0); await page.waitForTimeout(800) }
}
const away = (page: Page) => page.mouse.move(300, 300) // the Stage, clear of the tab, the chip and the window

test('hovering the tab opens the chat after a delay; leaving closes it', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const tab = page.getByTestId('chat-edge-tab')
  await expect(tab).toBeVisible()
  await expect(tab).toHaveAttribute('aria-label', /Show chat with .+ \((⌘|Ctrl\+)L\)/)
  await expect(tab.locator('img, svg, [class*=avatar]').first()).toBeVisible()
  const box = (await tab.boundingBox())!, vw = await page.evaluate(() => innerWidth), vh = await page.evaluate(() => innerHeight)
  expect(box.x + box.width).toBeGreaterThan(vw - 24) // on the right edge
  expect(box.height).toBeGreaterThan(box.width) // vertical
  expect(box.y + box.height / 2).toBeGreaterThan(vh * 0.6) // lower than centre
  await page.screenshot({ path: `${SHOTS}/idle-${test.info().project.name}.png` })
  await tab.hover()
  await expect(drawer(page)).toHaveCount(0) // not on a passing touch
  await expect(drawer(page).locator(".cs-chat-in")).toBeVisible()
  await expect(tab).toHaveAttribute('data-open', '')
  await expect(page.locator('.cs-chat-in textarea[aria-label="Message"]')).toBeFocused()
  await page.waitForTimeout(500) // the pointer sits on the window: stays up past the grace delay
  await expect(drawer(page)).toHaveCount(1)
  await page.screenshot({ path: `${SHOTS}/open-${test.info().project.name}.png` })
  await away(page)
  await expect(drawer(page)).toHaveCount(0)
  await expect(tab).not.toHaveAttribute('data-open', '')
})

test('a quick pass over the tab does not open the chat', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const tab = page.getByTestId('chat-edge-tab'), b = (await tab.boundingBox())!
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.waitForTimeout(60); await away(page)
  await page.waitForTimeout(500)
  await expect(drawer(page)).toHaveCount(0)
})

test('hover then type keeps the chat open until Esc', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  await page.getByTestId('chat-edge-tab').hover()
  const field = page.locator('.cs-chat-in textarea[aria-label="Message"]')
  await expect(field).toBeFocused()
  await page.keyboard.type('hi')
  await away(page)
  await page.waitForTimeout(900)
  await expect(drawer(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
})

test('click or Enter on the tab pins the chat open', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const tab = page.getByTestId('chat-edge-tab')
  await tab.focus(); await page.keyboard.press('Enter')
  await expect(drawer(page).locator(".cs-chat-in")).toBeVisible()
  await away(page)
  await page.waitForTimeout(900)
  await expect(drawer(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
})

test('the rail Bot chip opens the chat on hover too', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  await page.waitForTimeout(500) // the rail has settled under the pointer
  await page.locator('.top-rail .tr-bot').hover()
  await expect(drawer(page).locator(".cs-chat-in")).toBeVisible()
  await page.locator('.cs-chat-in').hover() // chip to window: still open
  await page.waitForTimeout(600)
  await expect(drawer(page)).toHaveCount(1)
  await away(page)
  await expect(drawer(page)).toHaveCount(0)
  await page.locator('.top-rail .tr-bot').click() // a press pins it
  await expect(drawer(page).locator(".cs-chat-in")).toBeVisible()
  await away(page); await page.waitForTimeout(900)
  await expect(drawer(page)).toHaveCount(1)
})

test('⌘U, ⌘I and ⌘O switch to their layout and never toggle', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  const wide = await page.evaluate(() => innerWidth >= 960) // a narrow window has no Split: ⌘I there shows the Stage, which has the window
  const press = async (k: string) => { await page.keyboard.press(`${MOD}+${k}`); await page.waitForTimeout(250) }
  await press('o'); expect(await currentLayout(page)).toBe('full')
  await press('o'); expect(await currentLayout(page)).toBe('full')
  await press('u'); expect(await currentLayout(page)).toBe('hidden')
  await press('u'); expect(await currentLayout(page)).toBe('hidden')
  await press('i'); expect(await currentLayout(page)).toBe(wide ? 'split' : 'full')
  await press('i'); expect(await currentLayout(page)).toBe(wide ? 'split' : 'full')
  await press('o'); expect(await currentLayout(page)).toBe('full')
  if (wide) { await press('i'); expect(await currentLayout(page)).toBe('split') }
  await page.keyboard.press(`${MOD}+Alt+3`); await page.waitForTimeout(250); expect(await currentLayout(page)).toBe('full')
  await page.keyboard.press(`${MOD}+Alt+3`); await page.waitForTimeout(250); expect(await currentLayout(page)).toBe('full')
  await press('u') // leave it as found
})
