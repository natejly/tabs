import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab, openStagePanel } from '../stage'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// Dragging the divider moves the whole tab strip. The tabs must ride along with it, not replay their slide at every step.
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>Page ${(req.url ?? '/').slice(2)}</title><h1>Page</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const tabs = (page: Page) => page.locator('.top-rail .bs-tab[data-kind="web"]')
const named = (page: Page, n: number) => tabs(page).filter({ hasText: `Page ${n}` })
const divider = (page: Page) => page.getByRole('separator', { name: 'Resize Stage' })

async function openPages(page: Page, count: number): Promise<void> {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  for (let n = 1; n <= count; n++) {
    await openNewTab(page)
    await gotoUrl(page, `http://127.0.0.1:${port}/p${n}`); await expect(tabs(page)).toHaveCount(n)
    await expect(named(page, n)).toHaveCount(1, { timeout: 20_000 })
  }
  await expect(divider(page)).toBeVisible()
}

type Watch = { slides: number; glides: string[] }
/** Counts what makes the strip flicker: a tab's slide (Element.animate; the fading copy of a closed tab has no data-tab-id and is left out), and a width or column of a tab or group easing on its own. */
async function watch(page: Page): Promise<void> {
  await page.waitForTimeout(400) // the opening slides are over
  await page.evaluate(() => {
    const w = window as unknown as { seen?: Watch; anim?: typeof Element.prototype.animate }
    if (!w.anim) {
      const anim = w.anim = Element.prototype.animate
      Element.prototype.animate = function (...a) { if (this.matches('.bs-tab[data-tab-id]')) w.seen!.slides++; return anim.apply(this, a) }
      document.addEventListener('transitionrun', (e) => { if ((e.target as Element).matches('.bs-tab, .bs-ug') && /width|flex|grid|transform/.test(e.propertyName)) w.seen!.glides.push(e.propertyName) }, true)
    }
    w.seen = { slides: 0, glides: [] }
    document.documentElement.setAttribute('data-input', 'pointer') // the shortcuts above were keys, and what a key does never slides
  })
}
const seen = (page: Page) => page.evaluate(() => (window as unknown as { seen: Watch }).seen)
const slides = async (page: Page) => (await seen(page)).slides

/** Drag the divider sideways in small steps, one a frame, as a hand does. */
async function dragDivider(page: Page, dx: number): Promise<void> {
  const b = (await divider(page).boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2
  await page.mouse.move(x, y); await page.mouse.down()
  for (let i = 1; i <= 12; i++) { await page.mouse.move(x + (dx * i) / 12, y); await page.waitForTimeout(16) }
  await page.mouse.up()
  expect(Math.abs((await divider(page).boundingBox())!.x - b.x), 'the divider moved').toBeGreaterThan(40)
}

test.beforeEach(async ({ page }) => { test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no Split') })

test('tabs stay put in the strip while the divider is dragged', async ({ page }) => {
  await openPages(page, 3)
  await watch(page)
  const before = (await tabs(page).first().boundingBox())!.x
  await dragDivider(page, -96)
  expect(Math.abs((await tabs(page).first().boundingBox())!.x - before)).toBeGreaterThan(40) // the strip did move
  expect(await seen(page)).toEqual({ slides: 0, glides: [] })
  await dragDivider(page, 240) // narrower: the tabs shrink too
  expect(await seen(page)).toEqual({ slides: 0, glides: [] })

  // a tab that really changes place still slides
  await tabs(page).nth(-2).hover(); await tabs(page).nth(-2).locator('.bs-x').click()
  await expect.poll(() => slides(page)).toBeGreaterThan(0)
})

test('with the panel on the left the strip keeps its left edge and only its width changes: still no slides', async ({ page, env }) => {
  const headers = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const cur = await (await fetch(`${env.url}/api/settings`, { headers })).json() as Record<string, unknown>
  const side = (stageSide: string) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers, body: JSON.stringify({ ...cur, stageSide }) })
  expect((await side('left')).ok).toBe(true)
  try {
    await openPages(page, 5) // reloads, so the setting is in
    const left = async () => (await tabs(page).first().boundingBox())!.x
    await watch(page)
    const before = await left()
    for (const dx of [-300, 300, -250]) await dragDivider(page, dx)
    expect(Math.abs((await left()) - before), 'the strip starts where it did').toBeLessThan(1)
    expect(await seen(page)).toEqual({ slides: 0, glides: [] })
  } finally { await side('right') }
})

test('a grouped strip rides along too, open and collapsed', async ({ page }) => {
  test.setTimeout(120_000)
  await openPages(page, 5)
  await named(page, 1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add tab to new group' }).click()
  await page.getByLabel('Group name').fill('Research'); await page.keyboard.press('Escape')
  for (const n of [2, 3]) {
    await named(page, n).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Add tab to group…' }).click()
    await page.getByRole('menuitem', { name: 'Research' }).click()
  }
  await expect(page.locator('.top-rail .bs-ug .bs-tab')).toHaveCount(3)
  await named(page, 2).click(); await page.mouse.move(2, 700)
  await watch(page)
  for (const dx of [-120, 300, -200]) await dragDivider(page, dx) // wide, down to icon-size tabs, and back
  expect(await seen(page)).toEqual({ slides: 0, glides: [] })

  // Collapsing glides the group's widths, then a drag has nothing left to replay.
  await page.locator('.top-rail .bs-gh').click()
  await expect.poll(async () => (await named(page, 1).boundingBox())?.width ?? 0).toBeLessThan(1)
  await page.mouse.move(2, 700)
  await watch(page)
  for (const dx of [120, -120]) await dragDivider(page, dx)
  expect(await seen(page)).toEqual({ slides: 0, glides: [] })

  // The loose tabs beside the group still slide when one closes.
  await named(page, 4).hover(); await named(page, 4).locator('.bs-x').click()
  await expect.poll(() => slides(page)).toBeGreaterThan(0)
})

test('closing a page still slides the tabs when the row\'s own buttons change with it', async ({ page }) => {
  await openPages(page, 2)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // a page with focus keeps the chord
  await openStagePanel(page) // Details: a tab with no toolbar, so the row shows Back and Forward and the strip has less room
  const details = page.locator('.top-rail .bs-tab[data-kind="pane"]')
  await expect(details).toHaveClass(/\bon\b/); await expect(page.locator('.tr-hist')).toHaveCount(2)
  await named(page, 2).click(); await expect(page.locator('.tr-hist')).toHaveCount(0)
  await watch(page)
  await named(page, 2).locator('.bs-x').click()
  await expect(details).toHaveClass(/\bon\b/); await expect(page.locator('.tr-hist')).toHaveCount(2)
  await expect.poll(() => slides(page)).toBeGreaterThan(0)
})
