import { expect, openBotChat, test, SHOWN_CHAT } from '../fixtures'
import type { Page } from '@playwright/test'
import { openStagePanel } from '../stage'

// Motion rules (docs/motion.md): nothing moves on first paint, by keyboard or with motion off; a closing dialog's ghost is never in the way; menus open out of their trigger.
test.beforeEach(async ({ env }) => {
  await env.app.evaluate(({ BrowserWindow }) => { for (const w of BrowserWindow.getAllWindows()) { w.webContents.setBackgroundThrottling(false); w.show(); w.focus() } })
})
const names = (page: Page) => page.evaluate(() => document.getAnimations().map((a) => (a as CSSAnimation).animationName).filter(Boolean))
const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' })
const openSettings = (page: Page) => page.getByRole('button', { name: 'Settings', exact: true }).first().click()

test('typing and then clicking does not replay the chat fade', async ({ page }) => {
  await openBotChat(page, 'Bot 02')
  await page.locator(`${SHOWN_CHAT} .composer:visible textarea`).press('a')
  await page.waitForTimeout(500)
  await page.mouse.click(5, 500)
  expect(await names(page)).not.toContain('view-in')
})

test('a dialog closed with the mouse leaves an empty, click-through ghost that goes away; by keyboard it leaves none', async ({ page }) => {
  await openSettings(page)
  await expect(settings(page)).toBeVisible()
  // slow the ghost down so it can be looked at
  await page.evaluate(() => document.documentElement.style.setProperty('--dur-close', '1500ms'))
  await page.getByRole('button', { name: 'Close settings' }).click()
  const ghost = page.locator('[data-ghost]')
  await expect(ghost).toHaveCount(1)
  await expect(settings(page)).toHaveCount(0)
  expect(await ghost.evaluate((g) => [g.textContent, g.querySelectorAll('[role],[class],button,input').length, getComputedStyle(g).pointerEvents])).toEqual(['', 0, 'none'])
  await openSettings(page) // the button under the ghost takes the click at once
  await expect(settings(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(settings(page)).toHaveCount(0)
  await expect(ghost).toHaveCount(0, { timeout: 4000 })
  await page.evaluate(() => document.documentElement.style.removeProperty('--dur-close'))
})

test('a menu opens out of the point that was clicked', async ({ page }) => {
  const tile = page.locator('.rail-tile.rail-bot').nth(1)
  const b = (await tile.boundingBox())!
  await tile.click({ button: 'right' })
  const menu = page.locator('.ui-pop.ui-menu')
  await expect(menu).toBeVisible()
  const [origin, box] = await menu.evaluate((m) => [(m as HTMLElement).style.transformOrigin, { x: (m as HTMLElement).offsetLeft, y: (m as HTMLElement).offsetTop }] as const)
  const [x, y] = origin.split(' ')
  expect(y === 'top' || y === 'bottom' || x === 'left' || x === 'right').toBe(true)
  // the origin is the corner at the pointer, not the middle of the menu
  const px = parseFloat(x!)
  if (!Number.isNaN(px)) expect(Math.abs(box.x + px - (b.x + b.width / 2))).toBeLessThan(12)
  await page.keyboard.press('Escape')
})

test('Panel animations at 0 stops all motion; Reduce Motion does too', async ({ page, env }) => {
  const h = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const before = await (await fetch(`${env.url}/api/settings`, { headers: h })).json()
  await openStagePanel(page, 'Details')
  const stageTransition = () => page.evaluate(() => getComputedStyle(document.querySelector('.stage')!).transitionProperty)
  expect(await stageTransition()).toContain('translate')
  try {
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify({ ...before, panelAnimation: 0 }) })
    await expect(page.locator('html[data-motion-off]')).toHaveCount(1)
    expect(await stageTransition()).toBe('none')
    await openSettings(page)
    await expect(settings(page)).toBeVisible()
    expect(await names(page)).not.toContain('set-modal-in')
    await page.getByRole('button', { name: 'Close settings' }).click()
    await expect(page.locator('[data-ghost]')).toHaveCount(0)
  } finally {
    await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: h, body: JSON.stringify(before) })
  }
  await expect(page.locator('html[data-motion-off]')).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openSettings(page)
  await expect(settings(page)).toBeVisible()
  expect(await names(page)).toEqual([])
  await page.getByRole('button', { name: 'Close settings' }).click()
  await expect(page.locator('[data-ghost]')).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
})
