import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { openNewTab } from '../stage'

// Full layout: moving the pointer to the chat-side window edge in the lower half opens the chat like hovering the tab; the upper half does nothing.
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

test('the lower half of the edge opens the chat; leaving folds it', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const zone = page.getByTestId('chat-edge-zone'), b = (await zone.boundingBox())!
  const vw = await page.evaluate(() => innerWidth), vh = await page.evaluate(() => innerHeight)
  expect(b.x + b.width).toBeGreaterThan(vw - 2) // flush with the edge
  expect(b.width).toBeLessThanOrEqual(6) // thin: a page scrollbar stays usable
  expect(b.y).toBeGreaterThan(vh * 0.4) // lower half only
  // The pointer lands on the very edge, well above the tab.
  await page.mouse.move(vw - 1, b.y + 20)
  await expect(drawer(page).locator('.cs-chat-in')).toBeVisible()
  await page.waitForTimeout(600) // resting on the edge keeps it up
  await expect(drawer(page)).toHaveCount(1)
  await away(page)
  await expect(drawer(page)).toHaveCount(0)
})

test('the upper half of the edge does nothing', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const vw = await page.evaluate(() => innerWidth), vh = await page.evaluate(() => innerHeight)
  await page.mouse.move(vw - 1, vh * 0.3)
  await page.waitForTimeout(600)
  await expect(drawer(page)).toHaveCount(0)
})

test('a press on the edge pins the chat open', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no floating chat')
  await intoFull(page)
  const b = (await page.getByTestId('chat-edge-zone').boundingBox())!
  await page.mouse.click(b.x + 1, b.y + 20)
  await expect(drawer(page).locator('.cs-chat-in')).toBeVisible()
  await away(page); await page.waitForTimeout(900)
  await expect(drawer(page)).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(drawer(page)).toHaveCount(0)
})

// Claude Code session tab: the session switcher is a tab on the view's top-left edge, not a chevron by the title. Hover brings the list out to the right; leaving folds it; a press pins it.
const ENGINES = [{ id: 'claude-code', label: 'Claude Code', ready: true, decides: false, models: [{ id: 'default', label: 'Default', isDefault: true }] }]
const mkRepo = (name: string) => {
  const d = join(mkdtempSync(join(tmpdir(), 'cc-edge-')), name); mkdirSync(d)
  for (const a of [['init', '-q', '-b', 'main'], ['config', 'user.email', 't@t'], ['config', 'user.name', 't'], ['commit', '-q', '--allow-empty', '-m', 'init']]) execFileSync('git', a, { cwd: d })
  return d
}
const call = async (env: { url: string; token: string }, method: string, path: string, body?: unknown) => {
  const r = await fetch(env.url + path, { method, headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`)
  return r.json() as Promise<any>
}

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
  await expect(view.locator('.ct-head [data-testid="ct-switcher"]')).toHaveCount(0) // not by the title any more
  const t = (await sw.boundingBox())!, v = (await view.boundingBox())!, title = (await view.locator('.ct-head .ct-row').first().boundingBox())!
  expect(Math.abs(t.x - v.x)).toBeLessThanOrEqual(1) // flush with the view's left edge
  expect(t.y).toBeLessThan(title.y + title.height) // at the top, beside the title
  expect(t.x + t.width).toBeLessThanOrEqual(title.x + 1) // clear of the title

  await sw.hover()
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: 'New session' })).toBeVisible()
  await menu.hover(); await page.waitForTimeout(600) // tab to list: stays up
  await expect(menu).toBeVisible()
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2)
  await expect(menu).toHaveCount(0)

  await page.waitForTimeout(800)
  await sw.click()
  await expect(menu).toBeVisible()
  await page.mouse.move(v.x + v.width / 2, v.y + v.height / 2); await page.waitForTimeout(800)
  await expect(menu).toBeVisible() // pinned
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
  const chips = page.locator('.composer').getByText('zone.txt')
  await fire('.stage .stage-body')
  await page.waitForTimeout(400)
  await expect(chips).toHaveCount(0)
  await expect(page.locator('.composer[data-dragging], .composer.dragging')).toHaveCount(0)
  await fire('.cs-chat .transcript, .cs-chat .composer') // the chat itself still takes it
  await expect(chips.first()).toBeVisible()
})
