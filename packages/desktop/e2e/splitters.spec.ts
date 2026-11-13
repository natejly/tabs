import { test, expect, boxOf, setMainSize } from './fixtures'
import type { Page } from '@playwright/test'

async function go(page: Page, label: string) {
  if (label === 'Settings') {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    return
  }
  await page.keyboard.press('ControlOrMeta+n')
  await page.locator('.palette input').fill(label)
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(page.locator('.palette')).toHaveCount(0)
}

async function openPanel(page: Page) {
  // Files opens a file in a fullscreen overlay now; the side-panel viewer is the Library tab of the Bot panel (#290).
  await page.keyboard.press('ControlOrMeta+n') // Bot 01 owns notes.md
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  if (!(await pane.isVisible())) await page.getByRole('button', { name: 'Show side panel' }).click()
  const back = pane.getByRole('button', { name: 'Close', exact: true })
  await back.or(pane.getByRole('tab', { name: 'Library' })).first().waitFor()
  if (!(await back.isVisible())) { // the pane remembers an open file across reloads
    await pane.getByRole('tab', { name: 'Library' }).click()
    await pane.getByText('notes.md', { exact: true }).first().click()
  }
  await expect(pane.getByRole('button', { name: 'Close', exact: true })).toBeVisible()
}

interface Spec {
  name: string
  label: string // aria-label of the separator
  pane: string // selector of the pane it resizes
  axis: 'x' | 'y'
  /** Direction of pointer travel (+1 = right/down) that grows the pane. */
  grow: 1 | -1
  /** Narrower sizes snap to min, so one grow step from min jumps straight to this. */
  snap?: number
  open(page: Page): Promise<void>
}

const SPECS: Spec[] = [
  { name: 'sidebar rail', label: 'Resize sidebar', pane: '.rail', axis: 'x', grow: 1, snap: 150, open: async () => {} },
  { name: 'Settings sidebar', label: 'Resize settings sidebar', pane: '.set-nav-wrap', axis: 'x', grow: 1, open: (p) => go(p, 'Settings') },
  {
    name: 'Bot details pane', label: 'Resize Bot panel', pane: '.right-pane', axis: 'x', grow: -1,
    open: async (p) => { await p.locator('.rail-bot').first().click(); await p.getByRole('button', { name: 'Show side panel' }).click() },
  },
  { name: 'viewer side panel', label: 'Resize Bot panel', pane: '.right-pane', axis: 'x', grow: -1, open: openPanel },
  // 'editor preview' (Resize preview) is gone: the file editor has no resizable preview pane since a963fa8c, and its split view is a fixed Side by side.
]

/** At <=1000 px the Bot panel is a fixed 300 px (styles.css) and its handle is hidden: nothing to drag. */
const fixedWidth = async (page: Page, s: Spec) => s.pane === '.right-pane' && (await page.evaluate(() => innerWidth)) <= 1000

const size = async (page: Page, s: Spec) => {
  const b = await boxOf(page.locator(s.pane))
  return Math.round(s.axis === 'x' ? b.width : b.height)
}
const sep = (page: Page, s: Spec) => page.getByRole('separator', { name: s.label })
const num = async (page: Page, s: Spec, attr: string) => Number(await sep(page, s).getAttribute(attr))

async function drag(page: Page, s: Spec, delta: number) {
  const b = await boxOf(sep(page, s))
  const x = b.x + b.width / 2, y = b.y + b.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  const steps = 6
  for (let i = 1; i <= steps; i++) await page.mouse.move(s.axis === 'x' ? x + (delta * i) / steps : x, s.axis === 'y' ? y + (delta * i) / steps : y)
  await page.mouse.up()
}

for (const s of SPECS) {
  test.describe(`splitter: ${s.name}`, () => {
    test.beforeEach(async ({ page }) => { await s.open(page); if (!(await fixedWidth(page, s))) await expect(sep(page, s)).toBeVisible() })

    test('narrow window: fixed width, no handle', async ({ page }) => {
      test.skip(!(await fixedWidth(page, s)), 'only below 1000 px')
      await expect(sep(page, s)).toBeHidden()
      expect(await size(page, s)).toBeLessThanOrEqual(300)
    })

    test('has separator semantics and a 1px line inside an 8px hit area', async ({ page }) => {
      test.skip(await fixedWidth(page, s), 'no handle below 1000 px; see the narrow-window test')
      const el = sep(page, s)
      await expect(el).toHaveAttribute('aria-orientation', s.axis === 'x' ? 'vertical' : 'horizontal')
      const [min, max, now] = await Promise.all([num(page, s, 'aria-valuemin'), num(page, s, 'aria-valuemax'), num(page, s, 'aria-valuenow')])
      expect(min).toBeLessThan(max)
      expect(now).toBeGreaterThanOrEqual(min)
      expect(now).toBeLessThanOrEqual(max)
      const b = await boxOf(el)
      expect(s.axis === 'x' ? b.width : b.height).toBeGreaterThanOrEqual(6)
      expect(s.axis === 'x' ? b.width : b.height).toBeLessThanOrEqual(8)
      expect(await el.evaluate((e) => getComputedStyle(e).cursor)).toBe(s.axis === 'x' ? 'col-resize' : 'row-resize')
    })

    test('drag +120 / -120 changes the pane within min/max, persists and resets on double-click', async ({ page, boot }) => {
      test.skip(await fixedWidth(page, s), 'no handle below 1000 px; see the narrow-window test')
      const [min, max, def] = [await num(page, s, 'aria-valuemin'), await num(page, s, 'aria-valuemax'), await num(page, s, 'aria-valuenow')]
      expect(await size(page, s), 'pane starts at its default size').toBeCloseTo(def, -1)
      await drag(page, s, 120 * s.grow)
      const grown = await size(page, s)
      expect(grown).toBeLessThanOrEqual(max + 1)
      expect(grown).toBeGreaterThanOrEqual(min - 1)
      expect(grown, 'growing drag').toBeGreaterThan(def)
      expect(grown).toBeCloseTo(Math.min(def + 120, max), -1)
      expect(await num(page, s, 'aria-valuenow')).toBe(grown)
      await drag(page, s, -240 * s.grow)
      const shrunk = await size(page, s)
      expect(shrunk, 'shrinking drag').toBeLessThan(grown)
      expect(shrunk).toBeGreaterThanOrEqual(min - 1)
      expect(shrunk).toBeLessThanOrEqual(max + 1)
      // never collapses past min even when dragged far further
      await drag(page, s, -2000 * s.grow)
      expect(await size(page, s)).toBeGreaterThanOrEqual(min - 1)
      await drag(page, s, 120 * s.grow)
      const kept = await num(page, s, 'aria-valuenow')
      await boot()
      await s.open(page)
      expect(await num(page, s, 'aria-valuenow'), 'size survives a reload').toBe(kept)
      expect(await size(page, s)).toBeCloseTo(kept, -1)
      await sep(page, s).dblclick()
      expect(await num(page, s, 'aria-valuenow'), 'double-click resets').toBe(def)
      expect(await size(page, s)).toBeCloseTo(def, -1)
    })

    test('keyboard: arrows step, Home/End jump to min/max', async ({ page }) => {
      test.skip(await fixedWidth(page, s), 'no handle below 1000 px; see the narrow-window test')
      const [min, max, def] = [await num(page, s, 'aria-valuemin'), await num(page, s, 'aria-valuemax'), await num(page, s, 'aria-valuenow')]
      const el = sep(page, s)
      await el.focus()
      const growKey = s.axis === 'x' ? (s.grow === 1 ? 'ArrowRight' : 'ArrowLeft') : (s.grow === 1 ? 'ArrowDown' : 'ArrowUp')
      const shrinkKey = s.axis === 'x' ? (s.grow === 1 ? 'ArrowLeft' : 'ArrowRight') : (s.grow === 1 ? 'ArrowUp' : 'ArrowDown')
      await page.keyboard.press(growKey)
      expect(await num(page, s, 'aria-valuenow')).toBe(Math.min(s.snap && def < s.snap ? s.snap : def + 16, max))
      await page.keyboard.press(shrinkKey)
      await page.keyboard.press(shrinkKey)
      expect(await num(page, s, 'aria-valuenow')).toBe(Math.max(def - 16, min))
      await page.keyboard.press('End')
      expect(await num(page, s, 'aria-valuenow')).toBe(max)
      await page.keyboard.press('Home')
      expect(await num(page, s, 'aria-valuenow')).toBe(min)
      expect(await size(page, s)).toBeCloseTo(min, -1)
    })
  })
}

test('panes are re-clamped when the window shrinks and stay on screen', async ({ page, env, size }) => {
  const s = SPECS[3]!
  await setMainSize(env.app, page, size.width, size.height) // an earlier test may have left the window at another size
  test.skip(await fixedWidth(page, s), 'the Bot panel has no handle and a fixed width below 1000 px')
  await s.open(page)
  await sep(page, s).focus()
  await page.keyboard.press('End')
  const before = await num(page, s, 'aria-valuenow')
  const win = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }))
  const small = Math.max(780, Math.round(win.w * 0.7))
  await setMainSize(env.app, page, small, win.h)
  if (small <= 1000) { // below 1000 px the panel is a fixed 300 px with no handle
    await expect(sep(page, s)).toBeHidden()
    await expect.poll(async () => (await boxOf(page.locator(s.pane))).width).toBeLessThanOrEqual(300)
  } else {
    await expect.poll(() => num(page, s, 'aria-valuenow')).toBeLessThanOrEqual(Math.round(small * 0.7))
  }
  const b = await boxOf(page.locator(s.pane))
  expect(b.x).toBeGreaterThanOrEqual(0)
  expect(b.x + b.width).toBeLessThanOrEqual(small + 2) // sub-pixel layout
  await setMainSize(env.app, page, win.w, win.h)
  expect(before).toBeGreaterThan(0)
})
