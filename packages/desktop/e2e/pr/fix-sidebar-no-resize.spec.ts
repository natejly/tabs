import { expect, test } from '../fixtures'

// The sidebar is a fixed 76px rail: no resize handle, no divider above the bottom icons, no heading text, and a width an older build saved is ignored.
const SHOTS = process.env.SIDEBAR_SHOTS // dir for the light/dark screenshots
const RAIL = 76
const width = (page: import('@playwright/test').Page) => page.locator('nav.rail').evaluate((n) => Math.round(n.getBoundingClientRect().width))

test('no divider above the bottom icons, and the bottom group stays apart', async ({ page }, info) => {
  await page.locator('.rail-nav').waitFor()
  const nav = await page.locator('.rail-nav').evaluate((n) => { const c = getComputedStyle(n); return { top: c.borderTopWidth, style: c.borderTopStyle, hr: n.parentElement!.querySelectorAll('hr, [role="separator"], .rail-div').length } })
  expect(nav.top).toBe('0px')
  expect(nav.hr).toBe(0)
  // still a separate group: the Bot list ends clear of the first bottom icon
  const gap = await page.evaluate(() => {
    const last = [...document.querySelectorAll('.rail-scroll .rail-tile')].pop()!.getBoundingClientRect()
    const first = document.querySelector('.rail-nav .rail-tile')!.getBoundingClientRect()
    return first.top - Math.min(last.bottom, document.querySelector('.rail-scroll')!.getBoundingClientRect().bottom)
  })
  expect(gap).toBeGreaterThanOrEqual(0)
  if (SHOTS) await page.locator('nav.rail').screenshot({ path: `${SHOTS}/rail-${info.project.name}.png` })
})

test('no resize handle, and dragging the right edge does not change the width', async ({ page }) => {
  await expect(page.locator('nav.rail')).toBeVisible()
  await expect(page.getByRole('separator', { name: 'Resize sidebar' })).toHaveCount(0)
  await expect(page.locator('nav.rail .splitter, nav.rail [role="separator"]')).toHaveCount(0)
  const b = (await page.locator('nav.rail').boundingBox())!
  expect(Math.round(b.width)).toBe(RAIL)
  const y = b.y + b.height / 2, x = b.x + b.width
  await page.mouse.move(x - 2, y); await page.mouse.down(); await page.mouse.move(x + 100, y, { steps: 6 }); await page.mouse.move(x + 220, y, { steps: 6 }); await page.mouse.up()
  expect(await width(page)).toBe(RAIL)
  // keyboard handle is gone too
  await page.locator('nav.rail').focus().catch(() => {})
  await page.keyboard.press('ArrowRight')
  expect(await width(page)).toBe(RAIL)
})

test('a stale saved wide width loads as the default and is dropped', async ({ page }) => {
  await page.evaluate(() => { localStorage.setItem('boathouse.railWidth', '320'); localStorage.setItem('rail-expanded', '1') })
  await page.reload()
  await page.locator('nav.rail').waitFor()
  expect(await width(page)).toBe(RAIL)
  await expect(page.locator('nav.rail')).not.toHaveClass(/wide/)
  expect(await page.evaluate(() => [localStorage.getItem('boathouse.railWidth'), localStorage.getItem('rail-expanded')])).toEqual([null, null])
})

test('no heading text in the rail; groups keep their names; avatars sit higher', async ({ page }) => {
  await expect(page.locator('.rail-scroll .rail-tile').first()).toBeVisible()
  const leaves = await page.locator('nav.rail').evaluate((n) => {
    const out: string[] = []
    const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT)
    for (let t = w.nextNode(); t; t = w.nextNode()) { const s = t.textContent!.trim(); if (s) out.push(s) }
    return out
  })
  for (const h of ['Crews', 'Recent', 'Bots', 'Pinned', 'Bench']) expect(leaves, `heading ${h}`).not.toContain(h)
  await expect(page.locator('.rail-head, .rail-legend')).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Crews' })).toBeVisible()
  await expect(page.getByRole('group', { name: /^(Bots|Recent)$/ })).toBeVisible()
  // the heading took ~34px (16 line + 10 pad + 8 gap); the first tile now starts within a tile's inset of the rail top
  const top = await page.evaluate(() => document.querySelector('.rail-scroll .rail-tile')!.getBoundingClientRect().top - document.querySelector('nav.rail')!.getBoundingClientRect().top)
  expect(top).toBeLessThan(12)
  // groups stay visibly apart
  const gap = await page.evaluate(() => { const g = [...document.querySelectorAll('.rail-group')]; return g[1]!.getBoundingClientRect().top - g[0]!.getBoundingClientRect().bottom })
  expect(gap).toBeGreaterThanOrEqual(8)
})

test('Cmd-B still hides and shows the sidebar', async ({ page }) => {
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  await page.keyboard.press('ControlOrMeta+b')
  await expect.poll(() => width(page)).toBe(0)
  await page.keyboard.press('ControlOrMeta+b')
  await expect.poll(() => width(page)).toBe(RAIL)
})
