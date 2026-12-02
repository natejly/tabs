import { test, expect } from '../fixtures'
import type { Page } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

/** Modal-like surfaces: every dialog/menu/popover body is opaque (no backdrop blur, alpha 1) and blocking dialogs share one scrim. SHOTS=<dir> also writes a screenshot per surface. */
const dir = process.env.SHOTS
const alpha = (c: string) => { const m = c.match(/[\d.]+/g)!.map(Number); return c.startsWith('rgba') || c.startsWith('color(') || m.length === 4 ? (m[3] ?? 1) : 1 }

async function surface(page: Page, name: string, sel: string, theme: string) {
  const el = page.locator(sel).first()
  await expect(el, name).toBeVisible()
  await page.waitForTimeout(500) // let the enter animation finish: a mid-fade frame is not the resting surface
  if (dir) { mkdirSync(join(dir), { recursive: true }); await page.screenshot({ path: join(dir, `${name}-${theme}.png`) }) }
  const s = await el.evaluate((e) => { const c = getComputedStyle(e); return { bg: c.backgroundColor, bf: c.backdropFilter, bdr: c.borderTopWidth } })
  expect.soft(alpha(s.bg), `${name} background is opaque (${s.bg})`).toBe(1)
  expect.soft(s.bf, `${name} has no backdrop blur`).toBe('none')
}

test('modal-like surfaces are opaque and share one scrim', async ({ page, theme }) => {
  const esc = () => page.keyboard.press('Escape')
  // palette
  await page.keyboard.press('ControlOrMeta+k')
  await surface(page, 'palette', '.palette', theme)
  // New Bot editor (blocking dialog) + scrim
  await page.locator('.palette input').fill('New bot')
  await page.getByRole('option', { name: /New bot/i }).first().click()
  await surface(page, 'bot-editor', '.ui-dialog', theme)
  const scrim = await page.locator('.ui-scrim').evaluate((e) => getComputedStyle(e).backgroundColor)
  expect.soft(alpha(scrim), `scrim ${scrim} dims the page`).toBeGreaterThanOrEqual(0.25)
  await esc()
  // Bot context menu, New crew dialog
  const bot = page.locator('.rail-bot').first()
  await bot.click({ button: 'right' })
  await surface(page, 'ctx-menu', '.ui-menu', theme)
  await esc()
  // composer: slash popup, model picker
  await bot.click()
  const ta = page.locator('.composer textarea').first()
  await ta.fill('/')
  await surface(page, 'slash-pop', '.slash-list', theme)
  await ta.fill('')
  await page.locator('.mp-trigger').first().click()
  await surface(page, 'model-picker', '.mp-card', theme)
  await esc()
  // toast: sileo draws the surface as an SVG fill, so check the fill is opaque rather than a CSS background
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d')
  const pill = page.locator('[data-sileo-toast] [data-sileo-pill]').first()
  await expect(page.locator('[data-sileo-toast]').first()).toBeVisible()
  await page.waitForTimeout(700) // spring finishes
  if (dir) { mkdirSync(join(dir), { recursive: true }); await page.screenshot({ path: join(dir, `toast-${theme}.png`) }) }
  expect.soft(alpha(await pill.evaluate((e) => getComputedStyle(e).fill)), 'toast fill is opaque').toBe(1)
  await page.keyboard.press('ControlOrMeta+Alt+Shift+d') // Dev mode back off
})
