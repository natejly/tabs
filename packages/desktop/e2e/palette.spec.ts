import { test, expect, inside, boxOf, viewport, expectInside } from './fixtures'
import type { Page } from '@playwright/test'

/** New crew is a Dev mode action (cuts/dev-only-surfaces). */
const devOn = async (page: Page) => { await page.keyboard.press('ControlOrMeta+Shift+t'); await expect(page.getByText('Dev mode on')).toBeVisible() }

const open = async (page: Page) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette-list').waitFor()
}

/** Highlights every row in turn (ArrowDown, wrapping once) and checks it is fully inside the list's scroll area and the window. */
async function walk(page: Page) {
  const rows = page.locator('.palette-list li[role=option]')
  // Typed searches land in two passes (keyword, then hybrid #285) and re-render the rows: wait until the list stops changing before walking it.
  let last = -1, still = 0
  while (still < 4) { const c = await rows.count(); still = c === last ? still + 1 : 0; last = c; await page.waitForTimeout(250) }
  const n = await rows.count()
  expect(n).toBeGreaterThan(0)
  const vp = await viewport(page)
  const palette = await boxOf(page.locator('.palette'))
  expect(inside(palette, vp), 'palette inside window').toBe(true)
  for (let i = 0; i <= n; i++) {
    const sel = page.locator('.palette-list li[aria-selected=true]')
    await expect(sel).toHaveCount(1)
    const list = page.locator('.palette-list')
    const label = (await sel.locator('.truncate').first().innerText()).trim()
    expect(label.length, 'row has text').toBeGreaterThan(0)
    await expectInside(sel, list, `row "${label}" inside the list scroll area`)
    await expectInside(sel, page, `row "${label}" inside the window`)
    const lab = sel.locator('.truncate').first()
    const cut = await lab.evaluate((e) => e.scrollWidth > e.clientWidth) // ellipsised
    if (cut) expect((await boxOf(lab)).width, `ellipsised label "${label}" keeps a readable width`).toBeGreaterThan(100)
    await page.keyboard.press('ArrowDown')
  }
}

test('palette: every item reachable by ArrowDown', async ({ page }) => {
  await devOn(page)
  await open(page)
  expect(await page.locator('.palette-list li[role=option]').count()).toBeGreaterThan(25)
  await expect(page.getByRole('option', { name: 'New bot', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'New crew', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'New routine', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Template: Coding', exact: true })).toHaveCount(0) // templates are typed-search only since #126
  await expect(page.getByRole('option', { name: 'Settings', exact: true })).toHaveCount(0)
  await expect(page.getByRole('option', { name: /^Settings:/ })).toHaveCount(0)
  await expect(page.getByRole('option', { name: 'Activity', exact: true })).toHaveCount(0)
  await expect(page.getByRole('option', { name: 'Usage', exact: true })).toHaveCount(0)
  await walk(page)
})

test('palette: type-to-filter keeps every match visible', async ({ page }) => {
  await open(page)
  const input = page.locator('.palette input')
  await input.fill('bot')
  await walk(page)
  await input.fill('s')
  await walk(page)
  await input.fill('zzzzqq')
  await expect(page.locator('.palette-none')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.palette')).toHaveCount(0)
})

test('palette: ArrowUp from the top wraps to the last item, scrolled into view', async ({ page }) => {
  await devOn(page)
  await open(page)
  // Sections run Bots, Actions (… Routines, New routine), Apps (Memory). Apps arrive from /api/apps after the palette opens, and the selection is an index, so wait for the final list before wrapping.
  await expect(page.locator('.palette-list li', { hasText: 'Memory' })).toBeVisible()
  await page.keyboard.press('ArrowUp')
  const sel = page.locator('.palette-list li[aria-selected=true]')
  await expect(sel).toContainText('Memory')
  await expectInside(sel, page.locator('.palette-list'), 'last row scrolled into view')
  await page.keyboard.press('ArrowUp')
  await expect(sel).toContainText('New routine')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await expect(sel).toContainText('New crew')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog', { name: 'New crew' })).toBeVisible()
})
