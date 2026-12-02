import { test, expect, inside, boxOf, viewport, expectInside } from './fixtures'
import type { Page } from '@playwright/test'

/** New crew is a Dev mode action (cuts/dev-only-surfaces). */
const devOn = async (page: Page) => { await page.keyboard.press('ControlOrMeta+Alt+Shift+d'); await expect(page.getByText('Dev mode on')).toBeVisible() }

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

test('⌘N commands: every item reachable by ArrowDown', async ({ page }) => {
  await devOn(page)
  await open(page)
  await page.locator('.palette input').fill('>')
  expect(await page.locator('.palette-list li[role=option]').count()).toBeGreaterThan(25)
  for (const n of ['New bot', 'New crew', 'New routine', 'Template: Coding', 'Models settings']) await expect(page.getByRole('option', { name: new RegExp(`^${n}( |$)`) })).toBeVisible() // the selected row's name carries its hint (Create ↵); the Bots settings page is gone (Bots edit in their own editor)
  await expect(page.getByRole('option', { name: 'Activity', exact: true })).toHaveCount(0)
  await expect(page.getByRole('option', { name: 'Usage', exact: true })).toHaveCount(0)
  await walk(page)
})

test('⌘N: type-to-filter keeps every match visible', async ({ page }) => {
  await open(page)
  const input = page.locator('.palette input')
  await input.fill('bot')
  await walk(page)
  await input.fill('s')
  await walk(page)
  await input.fill('>zzzzqq')
  await expect(page.locator('.palette-none')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.palette')).toHaveCount(0)
})

test('⌘N commands: ArrowUp from the top wraps to the last command, scrolled into view', async ({ page }) => {
  await devOn(page)
  await open(page)
  await page.locator('.palette input').fill('>')
  await expect.poll(() => page.locator('.palette-list li[role=option]').count()).toBeGreaterThan(25) // plugin actions load after the box opens and re-render the list
  await page.keyboard.press('ArrowUp')
  // In the page, not via boxOf: the list re-renders as late actions land, and a row that is briefly detached has no box.
  await expect.poll(() => page.evaluate(() => {
    const row = document.querySelector('.palette-list li[aria-selected=true]'), list = document.querySelector('.palette-list')
    if (!row || !list) return false
    const a = row.getBoundingClientRect(), b = list.getBoundingClientRect()
    return a.height > 0 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1
  }), { message: 'last row scrolled into view' }).toBe(true)
  await page.keyboard.press('Escape')
})

test('⌘K opens the Open box like ⌘N (#1171, 270f53d05)', async ({ page }) => {
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.locator('.palette')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('.palette')).toHaveCount(0)
})
