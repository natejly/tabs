import { test, expect, inside, boxOf, viewport, expectInside } from './fixtures'
import type { Page } from '@playwright/test'

const open = async (page: Page) => {
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette-list').waitFor()
}

/** Highlights every row in turn (ArrowDown, wrapping once) and checks it is fully inside the list's scroll area and the window. */
async function walk(page: Page) {
  const rows = page.locator('.palette-list li[role=option]')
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
  await open(page)
  expect(await page.locator('.palette-list li[role=option]').count()).toBeGreaterThan(3) // minimal default palette since #126
  await expect(page.getByRole('option', { name: 'New bot', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'New crew', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Template: Coding', exact: true })).toHaveCount(0) // templates are typed-search only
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
  await open(page)
  await page.keyboard.press('ArrowUp')
  const sel = page.locator('.palette-list li[aria-selected=true]')
  await expect(sel).toHaveAttribute('id', (await page.locator('.palette-list li[role=option]').last().getAttribute('id')) ?? '') // wrapped to whatever the last row is
  await expectInside(sel, page.locator('.palette-list'), 'last row scrolled into view')
})
