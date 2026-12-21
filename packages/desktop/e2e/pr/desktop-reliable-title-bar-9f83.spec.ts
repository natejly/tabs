import { mkdirSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { gotoUrl, openNewTab } from '../stage'

// Title bar: every empty part drags the window (tabs scrolled out of the strip no longer punch no-drag holes in it), ⌘U/⌘I/⌘O work at every width, and the Chrome-style tab strip.
// Real window drags can't be automated (CDP input ignores app regions), so the drag test rebuilds the window's drag mask the way Chromium does: every visible element's
// -webkit-app-region box, unclipped, in tree order, later winning. Screenshots go to the temp dir for a look by eye.
const SHOTS = join(tmpdir(), 'tabs-qa', 'title-bar'); mkdirSync(SHOTS, { recursive: true })

let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>${req.url === '/p0' ? 'A rather long page title that will not fit in a tab' : `Page ${req.url}`}</title><body>hi`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })

/** Points of the 40px bar that the mask says are no-drag only because of something inside a tab scroller that lies outside that scroller's box. */
const holes = (page: Page) => page.evaluate(() => {
  const regions: { drag: boolean; r: DOMRect; el: Element }[] = []
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    const m = cs.getPropertyValue('-webkit-app-region') || cs.getPropertyValue('app-region')
    if ((m !== 'drag' && m !== 'no-drag') || cs.visibility !== 'visible' || cs.display === 'contents') continue
    const r = el.getBoundingClientRect()
    if (r.width && r.height) regions.push({ drag: m === 'drag', r, el })
  }
  const out: string[] = []
  for (let y = 2; y < 40; y += 4) for (let x = 2; x < innerWidth; x += 4) {
    let g: (typeof regions)[number] | null = null
    for (const c of regions) if (x >= c.r.left && x < c.r.right && y >= c.r.top && y < c.r.bottom) g = c
    if (!g || g.drag) continue
    const box = g.el.closest('.bs-scroll, .bs-bot-list')
    if (!box) continue
    const b = box.getBoundingClientRect()
    if (x < b.left || x >= b.right) out.push(`${x},${y} ${g.el.className}`)
  }
  return out
})
/** The mask's verdict at one point. */
const dragAt = (page: Page, x: number, y: number) => page.evaluate(([px, py]) => {
  let d: boolean | null = null
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    const m = cs.getPropertyValue('-webkit-app-region') || cs.getPropertyValue('app-region')
    if ((m !== 'drag' && m !== 'no-drag') || cs.visibility !== 'visible' || cs.display === 'contents') continue
    const r = el.getBoundingClientRect()
    if (px >= r.left && px < r.right && py >= r.top && py < r.bottom) d = m === 'drag'
  }
  return d
}, [x, y])

const openTabs = async (page: Page, n: number) => {
  for (let i = 0; i < n; i++) { await openNewTab(page); await gotoUrl(page, `${base}/p${i}`); await expect(page.locator('.bs-tab', { hasText: i === 0 ? 'A rather long' : `Page /p${i}` }).first()).toBeVisible() }
}

test('an overflowing tab strip leaves the rest of the title bar draggable; tabs, the gap after them and the new-tab button behave', async ({ page, env }) => {
  for (const w of [1600, 800]) {
    await setMainSize(env.app, page, w, 900)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
    if (!(await page.locator('.bs-tab').count())) await openTabs(page, 9)
    for (const key of ['ControlOrMeta+i', 'ControlOrMeta+o']) {
      await page.keyboard.press(key); await page.waitForTimeout(500)
      const scroller = page.locator('.top-rail .bs-scroll')
      await expect.poll(() => scroller.evaluate((s) => s.scrollWidth > s.clientWidth), { message: `${w}px ${key}: the strip overflows` }).toBe(true)
      for (const at of ['end', 'start'] as const) {
        await scroller.evaluate((s, a) => { s.scrollLeft = a === 'end' ? s.scrollWidth : 0 }, at)
        await page.waitForTimeout(300)
        expect(await holes(page), `${w}px ${key} scrolled to the ${at}: no-drag holes outside the strip`).toEqual([])
        // a tab in view is a click target, not a window drag
        const shown = page.locator('.top-rail .bs-tab:not([data-off])').first()
        const tb = (await shown.boundingBox())!, sb = (await scroller.boundingBox())!
        const x = Math.max(tb.x, sb.x) + 20
        expect(await dragAt(page, x, tb.y + tb.height / 2), `${w}px ${key}: a visible tab is no-drag`).toBe(false)
      }
      // the new-tab button stays a button; the empty bar right after it drags
      const nt = (await page.getByTestId('new-tab-btn').boundingBox())!
      expect(await dragAt(page, nt.x + nt.width / 2, nt.y + nt.height / 2)).toBe(false)
      const right = (await page.locator('.top-rail .tr-right').boundingBox())!
      if (right.x - (nt.x + nt.width) > 12) expect(await dragAt(page, nt.x + nt.width + 6, 20), `${w}px ${key}: the gap after the new-tab button drags`).toBe(true)
      expect(await dragAt(page, 20, 30), 'the bar under the traffic lights drags').toBe(true)
    }
  }
})

test('⌘U, ⌘I and ⌘O change what is on screen at any width; a narrow ⌘I brings the chat over the Stage', async ({ page, env }) => {
  const stage = page.locator('.chat-stage'), chat = page.locator('.cs-chat')
  for (const w of [1600, 700, 520]) {
    await setMainSize(env.app, page, w, 900)
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w)
    await page.keyboard.press('ControlOrMeta+u')
    await expect(stage).toHaveAttribute('data-stage', 'off'); await expect(chat).toBeVisible()
    await page.keyboard.press('ControlOrMeta+i')
    await expect(stage).toHaveAttribute('data-stage', 'on')
    await expect(chat, `${w}px: Split shows the chat`).toBeVisible()
    await expect(page.locator('.stage')).toBeVisible()
    if (w < 960) {
      await expect(chat).toHaveClass(/\bover\b/)
      await page.screenshot({ path: join(SHOTS, `narrow-split-${w}.png`) })
      await page.keyboard.press('ControlOrMeta+o')
      await expect(chat, `${w}px: Full is the Stage alone`).toBeHidden()
      await page.keyboard.press('ControlOrMeta+i'); await expect(chat).toBeVisible()
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await page.keyboard.press('Escape'); await expect(chat, 'Esc puts the drawer away').toBeHidden()
      await expect(stage).toHaveAttribute('data-stage', 'on')
    } else await expect(chat).not.toHaveClass(/\bover\b/)
    await page.keyboard.press('ControlOrMeta+u')
    await expect(stage).toHaveAttribute('data-stage', 'off'); await expect(chat).toBeVisible()
  }
})

test('Chrome-style tabs: 8px top corners, no ink bar, 13px titles that fade, 240px max, dividers between resting tabs', async ({ page, env }, info) => {
  await setMainSize(env.app, page, 1600, 900)
  await openTabs(page, 4)
  await page.locator('.bs-tab').nth(1).locator('.bs-body').click()
  await page.waitForTimeout(400)
  const on = page.locator('.top-rail .bs-tab.on')
  const s = await on.evaluate((el) => { const c = getComputedStyle(el); return { r: c.borderTopLeftRadius, shadow: c.boxShadow, max: c.maxWidth, bg: c.backgroundColor } })
  expect(s.r).toBe('8px'); expect(s.shadow).toBe('none'); expect(s.max).toBe('240px')
  const stageBg = await page.locator('.stage').evaluate((el) => getComputedStyle(el).backgroundColor)
  expect(s.bg, 'the active tab is the toolbar row\'s own surface').toBe(stageBg)
  expect(await on.locator('.bs-body').evaluate((el) => getComputedStyle(el).fontSize)).toBe('13px')
  const long = page.locator('.top-rail .bs-tab', { hasText: 'A rather long' }).locator('.bs-title')
  await expect(long).toHaveAttribute('data-fade', /.*/)
  expect(await long.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('clip')
  await page.locator('.top-rail .bs-tab').nth(3).hover()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(SHOTS, `strip-${info.project.name}.png`), clip: { x: 0, y: 0, width: 1600, height: 110 } })
})
