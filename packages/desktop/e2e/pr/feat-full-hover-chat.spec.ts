import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { currentLayout } from '../stage'

// Full layout: the edge tab toggles the chat window on a click (no hover). ⌘U/⌘I/⌘O only switch, never toggle.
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

test('click or Enter on the tab opens the chat and it stays until closed', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const tab = page.getByTestId('chat-edge-tab')
  await tab.focus(); await page.keyboard.press('Enter')
  await expect(drawer(page).locator(".cs-chat-in")).toBeVisible()
  await away(page)
  await page.waitForTimeout(900)
  await expect(drawer(page)).toHaveCount(1)
  await page.locator('.cs-chat-in textarea[aria-label="Message"]').first().focus() // Esc folds it with focus inside
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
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
