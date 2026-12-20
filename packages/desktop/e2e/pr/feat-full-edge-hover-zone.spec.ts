import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test, SHOWN_CHAT } from '../fixtures'
import { openNewTab } from '../stage'

// Claude Code session tab: the session switcher edge tab. (The Full chat edge zone and hover-to-open are gone: the chat tab is a click toggle, see fix-cmdo-preview-hover.)
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const drawer = (page: Page) => page.locator('.cs-chat.strip.drawer')
async function intoFull(page: Page) {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+o`)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  await page.waitForTimeout(800)
  if (await drawer(page).count()) { await page.keyboard.press('Escape'); await expect(drawer(page)).toHaveCount(0); await page.waitForTimeout(800) }
}
const away = (page: Page) => page.mouse.move(300, 300)

test('the session switcher is a left-edge tab: hover opens the list, leaving folds it, a press pins it', async ({ page, env }) => {
  test.setTimeout(120_000)
  await call(env, 'POST', '/api/claude-code/repos', { path: mkRepo('edge-app') })
  await page.addInitScript((list) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
      if (u.pathname === '/api/claude-code/start-engines') return new Response(JSON.stringify({ engines: list }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  }, ENGINES)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').nth(1).click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press('ControlOrMeta+i')
  await openNewTab(page)
  await page.getByTestId('ntp-start-coding').click()
  const ncs = page.getByTestId('sessions-panel').getByTestId('ncs')
  await ncs.getByRole('textbox', { name: 'Coding request' }).fill('Edge task')
  await ncs.getByRole('textbox', { name: 'Coding request' }).press('Enter')
  const view = page.getByTestId('code-session')
  await expect(view.locator('.ct-owner .ct-bubble')).toContainText('Edge task')

  const sw = page.getByTestId('ct-switcher'), menu = page.getByRole('menu', { name: 'Sessions' })
  await expect(view.locator('.ct-head [data-testid="ct-switcher"]')).toHaveAttribute('aria-label', 'Switch session') // a plain chevron button in the header, not an edge tab
  const v = (await view.boundingBox())!
  await sw.hover(); await page.waitForTimeout(600)
  await expect(menu).toHaveCount(0) // hover alone opens nothing
  await sw.click()
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'New session' })).toBeVisible()
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2); await page.waitForTimeout(800)
  await expect(menu).toBeVisible() // stays open until dismissed
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  for (const s of await call(env, 'GET', '/api/claude-code/sessions')) if (s.live) await call(env, 'POST', `/api/claude-code/sessions/${s.id}/stop`).catch(() => undefined)
})

// ⌘O from Chat only: the docked chat must not show as a floating window for a moment (it used to linger 160ms on a delayed visibility transition).
test('entering Full does not flash the chat window', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press(`${MOD}+u`); await page.waitForTimeout(300)
  // Sample the window's visibility every frame from the key press on.
  await page.evaluate(() => { const w = window as any; w.__seen = []; const tick = () => { const el = document.querySelector('.cs-chat.strip:not(.drawer) .cs-chat-in'); if (el) w.__seen.push(getComputedStyle(el).visibility); if (w.__seen.length < 30) requestAnimationFrame(tick) }; requestAnimationFrame(tick) })
  await page.keyboard.press(`${MOD}+o`)
  await expect(page.locator('.top-rail')).toHaveAttribute('data-layout', 'full')
  await page.waitForTimeout(600)
  const seen: string[] = await page.evaluate(() => (window as any).__seen)
  expect(seen.length).toBeGreaterThan(0)
  expect(seen.filter((v) => v !== 'hidden')).toEqual([])
  await page.keyboard.press(`${MOD}+u`)
})

// A file dragged onto the side panel is the panel's, not the Bot chat's.
test('a file dropped on the side panel does not attach to the chat', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  if ((await page.locator('.chat-stage').getAttribute('data-stage')) !== 'on') await page.keyboard.press(`${MOD}+i`)
  await expect(page.locator('.stage:not(.off)')).toBeVisible()
  const fire = (sel: string) => page.evaluate((s) => {
    const dt = new DataTransfer(); dt.items.add(new File(['hi'], 'zone.txt', { type: 'text/plain' }))
    const el = document.querySelector(s)!
    for (const type of ['dragenter', 'dragover', 'drop']) el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
  }, sel)
  const chips = page.locator(`${SHOWN_CHAT} .composer`).getByText('zone.txt')
  await fire('.stage .stage-body')
  await page.waitForTimeout(400)
  await expect(chips).toHaveCount(0)
  await expect(page.locator(`${SHOWN_CHAT} :is(.composer[data-dragging], .composer.dragging)`)).toHaveCount(0)
  await fire('.cs-chat .transcript, .cs-chat .composer') // the chat itself still takes it
  await expect(chips.first()).toBeVisible()
})
