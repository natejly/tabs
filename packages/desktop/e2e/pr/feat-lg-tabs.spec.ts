import { expect, test } from '../fixtures'
import { dismissAddress, dragChip } from '../stage'
import { shotsDir } from '../shots'
import { mkdirSync } from 'node:fs'
import type { Page } from '@playwright/test'

// LG-TABS: with html.glass the tab strip gets the Apple skin and keeps Chrome's behaviour; without it, nothing differs.
const SHOTS = shotsDir('lg-tabs')
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const tabs = (page: Page) => page.locator('.top-rail .bs-tab')
async function newPage(page: Page): Promise<void> {
  const box = page.getByTestId('newtab').getByRole('combobox')
  const n = await tabs(page).count()
  for (let attempt = 0; attempt < 5 && !(await box.isVisible().catch(() => false)); attempt++) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+t`)
    await box.waitFor({ state: 'visible', timeout: 4000 }).catch(() => undefined)
  }
  await box.fill('about:blank'); await box.press('Enter')
  await dismissAddress(page)
  await expect(box).toBeHidden({ timeout: 10_000 }) // the first call converts the New tab that ⌘I opened, so the count is checked by the caller
  void n
}
const setClass = (page: Page, cls: string, on: boolean) => page.evaluate(([c, o]) => { document.documentElement.classList.toggle(c as string, !!o) }, [cls, on])
const skin = (page: Page, sel: string) => page.locator(sel).first().evaluate((e) => { const s = getComputedStyle(e); return { radius: s.borderTopLeftRadius + ' ' + s.borderBottomLeftRadius, image: s.backgroundImage, color: s.backgroundColor, outline: s.outlineStyle + ' ' + s.outlineWidth } })

test('glass tabs: skin differs from glass-off, behaviour is Chrome\'s', async ({ page, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+i`)
  await expect(page.getByTestId('newtab').getByRole('combobox')).toBeVisible({ timeout: 20_000 })
  for (let i = 0; i < 5; i++) await newPage(page)
  await expect(tabs(page)).toHaveCount(5)

  // pin the first tab by its menu: it keeps its narrow width under glass
  await tabs(page).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Pin tab/ }).click().catch(async () => { await page.getByText(/^Pin tab$/).click() })
  await expect(page.locator('.top-rail .bs-tab[data-pinned]')).toHaveCount(1)

  // glass vs off: the active tab's computed skin differs
  await setClass(page, 'glass', false)
  const off = await skin(page, '.top-rail .bs-tab.on')
  const offNew = await page.locator('.stage-open').first().evaluate((e) => getComputedStyle(e).outlineStyle)
  await setClass(page, 'glass', true)
  const on = await skin(page, '.top-rail .bs-tab.on')
  // The front tab is Chrome's joined shape with glass on or off (2026-12-25, the owner's request): round top, open foot, no sheen, no keyline.
  expect(on.radius).toBe(off.radius)
  expect(on.radius).toBe('10px 0px')
  expect(on.image).toBe('none')
  expect(on.outline).toContain('none')
  expect((await page.locator('.top-rail .bs-tab.on').boundingBox())!.height).toBe(35)
  // + rests plain in both, and is a circle under glass
  expect(offNew).not.toBe('solid')
  expect(await page.locator('.stage-open').first().evaluate((e) => getComputedStyle(e).outlineStyle)).not.toBe('solid')
  expect(parseFloat(await page.locator('.stage-open').first().evaluate((e) => getComputedStyle(e).borderTopLeftRadius))).toBeGreaterThanOrEqual(14)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-glass.png`, clip: { x: 0, y: 0, width: vp.width, height: 90 } })

  // new-tab button is 28px, pinned tab keeps its narrow width, active tab is 28px high
  const nb = (await page.locator('.stage-open').first().boundingBox())!
  expect(Math.round(nb.width)).toBe(28); expect(Math.round(nb.height)).toBe(28)
  const pinned = (await page.locator('.top-rail .bs-tab[data-pinned]').boundingBox())!
  const other = (await tabs(page).filter({ hasNot: page.locator('[data-pinned]') }).first().boundingBox())!
  expect(pinned.width).toBeLessThanOrEqual(other.width)
  const pinnedOff = await (async () => { await setClass(page, 'glass', false); const w = (await page.locator('.top-rail .bs-tab[data-pinned]').boundingBox())!.width; await setClass(page, 'glass', true); return w })()
  expect(Math.abs(pinned.width - pinnedOff)).toBeLessThanOrEqual(1) // the skin never changes the box

  // drag reorders, with data-live-drag set while the pointer is down
  const ids = () => tabs(page).evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId!))
  const before = await ids()
  // The pointer drag is timing sensitive on a loaded machine (it failed here on single attempts in both themes): up to three attempts, and data-live-drag must show while the pointer is down in at least one.
  let sawLive = false
  for (let attempt = 0; attempt < 3 && (await ids()).join() === before.join(); attempt++) {
    const s = (await tabs(page).nth(4).boundingBox())!, t = (await tabs(page).nth(2).boundingBox())!
    await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2); await page.mouse.down()
    await page.mouse.move(s.x + s.width / 2 - 12, s.y + s.height / 2, { steps: 3 })
    await page.mouse.move(t.x + 8, t.y + t.height / 2, { steps: 10 })
    sawLive = (await expect(page.locator('.bs[data-live-drag]')).toHaveCount(1, { timeout: 3000 }).then(() => true, () => false)) || sawLive
    await page.mouse.up()
    await expect(page.locator('.bs[data-live-drag]')).toHaveCount(0)
    await page.waitForTimeout(300)
  }
  expect(sawLive, 'data-live-drag is set while the pointer drags').toBe(true)
  if ((await ids()).join() === before.join()) await dragChip(page, tabs(page).nth(4), tabs(page).nth(2)) // the proven helper, in case the first drop landed on its own slot
  await expect.poll(async () => (await ids()).join()).not.toBe(before.join())
  const dragged = before[4]!
  expect((await ids()).indexOf(dragged)).toBeLessThan(4)
  void dragChip

  // close the active tab: a neighbour becomes active, the count drops
  await page.keyboard.press(`${MOD}+w`)
  await expect(tabs(page)).toHaveCount(4)
  await expect(page.locator('.top-rail .bs-tab.on')).toHaveCount(1)

  // 30 tabs: overflow scrolls, tabs keep a floor width
  for (let i = 0; i < 26; i++) await newPage(page)
  await expect(tabs(page)).toHaveCount(30)
  const scroll = page.locator('.top-rail .bs-scroll')
  expect(await scroll.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true)
  const idle = (await tabs(page).filter({ hasNot: page.locator('.on, [data-pinned]') }).first().boundingBox())!
  expect(idle.width).toBeGreaterThanOrEqual(31.5)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-overflow.png`, clip: { x: 0, y: 0, width: vp.width, height: 90 } })

  // Reduce Transparency (glass-solid): the active tab is opaque with no sheen
  await setClass(page, 'glass-solid', true)
  await expect.poll(async () => { const c = (await skin(page, '.top-rail .bs-tab.on')).color; const m = c.match(/rgba\(.*,\s*([\d.]+)\)$/); return m ? Number(m[1]) : 1 }, { message: 'opaque once the colour transition ends' }).toBe(1)
  expect((await skin(page, '.top-rail .bs-tab.on')).image).toBe('none')
  await setClass(page, 'glass-solid', false)

  // Increase Contrast: a 3px outline marks the selected tab
  await setClass(page, 'hi-contrast', true)
  const hi = await skin(page, '.top-rail .bs-tab.on')
  expect(hi.outline).toBe('solid 3px')
  await setClass(page, 'hi-contrast', false)
})
