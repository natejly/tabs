import { expect, test } from '../fixtures'
import { dismissAddress, gotoUrl, openNewTab, showChat } from '../stage'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Locator, Page } from '@playwright/test'

// A tab dragged onto its own pane opens a picker for the other side; Split right / Split down grow the split to a 2x2; dividers resize, panes close, the layout persists.
// 127.0.0.1 fixture pages and a seeded Library file only.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Page ${p.slice(1)}</title><body style="margin:0;background:#cfe;min-height:100vh;font:20px sans-serif"><h1 style="margin:0;padding:16px">${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

const PANES = '.stage-body > .stage-item.split'
const pickerOf = (page: Page) => page.getByTestId('pane-picker')
async function openWeb(page: Page, name: string): Promise<void> {
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/${name}`)
  await page.locator('.stage-item[data-kind="web"]:not(.kept) webview').first().waitFor()
  await expect(chip(page, name)).toBeVisible()
  await dismissAddress(page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()) // a loaded page's guest keeps the keyboard, so the next ⌘T would go to it
}
const chip = (page: Page, name: string) => page.locator('.top-rail .bs-tab', { hasText: `Page ${name}` })
const body = async (page: Page) => (await page.locator('.stage-body').boundingBox())!
const paneBox = async (page: Page, n: number) => (await page.locator(`${PANES}[data-slot="${n}"]`).boundingBox())!
/** Drag a chip with real mouse steps (dragstart needs a few moves) and park over `at`; the caller releases. */
async function dragChip(page: Page, from: Locator, at: () => Promise<{ x: number; y: number }>): Promise<void> {
  await from.scrollIntoViewIfNeeded()
  const s = (await from.locator('.bs-body').boundingBox())!
  await page.mouse.move(s.x + 20, s.y + 14); await page.mouse.down()
  for (let i = 1; i <= 12; i++) { await page.mouse.move(s.x + 20 + i * 10, s.y + 14 + i * 12); await page.waitForTimeout(30) }
  const p = await at()
  await page.mouse.move(p.x, p.y, { steps: 8 })
}
/** The centre of the diagonal quarter of pane `n`'s zone for `edge`. */
const zonePoint = (page: Page, n: number, edge: 'left' | 'right' | 'top' | 'bottom') => async () => {
  const z = page.locator(`[data-testid="split-zone-${edge}"][data-pane="${n}"]`)
  await z.waitFor({ state: 'attached' })
  const b = (await z.boundingBox())!
  const f = { left: [0.12, 0.5], right: [0.88, 0.5], top: [0.5, 0.12], bottom: [0.5, 0.88] }[edge]!
  return { x: b.x + b.width * f[0]!, y: b.y + b.height * f[1]! }
}
const menu = async (page: Page, c: Locator, item: RegExp) => { await c.click({ button: 'right' }); await page.getByRole('menuitem', { name: item }).dispatchEvent('click') } // at small width the menu sits under a divider: a pointer click would land on it
/** Guest page size vs its pane for every shown web tab: the page tracks its pane (the pane box minus nothing: web tabs have no header in a split). */
async function measure(page: Page) {
  return page.evaluate(async () => {
    const out: { slot: string | null; pane: [number, number, number, number]; view: [number, number, number, number]; guest: [number, number] }[] = []
    for (const item of document.querySelectorAll<HTMLElement>('.stage-item[data-kind="web"]:not(.kept)')) {
      const wv = item.querySelector('webview') as (HTMLElement & { executeJavaScript(c: string): Promise<[number, number]> }) | null
      if (!wv) continue
      const p = item.getBoundingClientRect(), v = wv.getBoundingClientRect()
      out.push({ slot: item.dataset.slot ?? null, pane: [p.left, p.top, p.right, p.bottom], view: [v.left, v.top, v.right, v.bottom], guest: await wv.executeJavaScript('[innerWidth, innerHeight]') })
    }
    return out
  })
}
async function settle(page: Page, label: string, want: number): Promise<void> {
  let last: Awaited<ReturnType<typeof measure>> = []
  await expect.poll(async () => {
    await page.waitForTimeout(150)
    last = await measure(page)
    // left, right and bottom edges match the pane (a toolbar sits at the top), and the guest's own size is the element's
    return last.length === want && last.every((r) => Math.abs(r.view[0] - r.pane[0]) <= 2 && Math.abs(r.view[2] - r.pane[2]) <= 2 && Math.abs(r.view[3] - r.pane[3]) <= 2 && Math.abs(r.guest[0] - (r.view[2] - r.view[0])) <= 2 && Math.abs(r.guest[1] - (r.view[3] - r.view[1])) <= 2)
  }, { message: `${label}: every page is on its pane ${JSON.stringify(last)}`, timeout: 10_000 }).toBe(true)
}
async function drag(page: Page, sel: string, to: { x?: number; y?: number }, along = 0.5): Promise<void> { // `along`: where on the divider to grab it (a column divider crosses the row dividers at its middle)
  const b = (await page.locator(sel).boundingBox())!, x = b.x + (to.x === undefined ? b.width * along : b.width / 2), y = b.y + (to.y === undefined ? b.height * along : b.height / 2)
  await page.mouse.move(x, y); await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + (((to.x ?? x) - x) * i) / 8, y + (((to.y ?? y) - y) * i) / 8)
  await page.mouse.up()
}

test('split grid: drag a tab onto itself for a picker, build a 2x2, resize, persist, close panes', async ({ page, size: vp }) => {
  test.setTimeout(300_000)
  page.on('console', (m) => { if (m.text().includes('DBG')) console.log(m.text()) })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot[aria-label="Bot 01"]').click() // owns the seeded Library files
  await expect(page.locator('.cs-chat')).toBeVisible()
  await page.keyboard.press(`${MOD}+t`)
  await page.getByTestId('newtab').getByRole('combobox').fill('extra-1')
  await page.getByTestId('newtab').getByRole('option').filter({ hasText: 'extra-1.md' }).click()
  await expect(page.locator('.stage-item[data-kind="file"]:not(.kept)')).toBeVisible()
  for (const n of ['one', 'two', 'three', 'four']) await openWeb(page, n)
  await expect(page.locator('.top-rail .bs-tab')).toHaveCount(5)
  await expect(page.locator(PANES)).toHaveCount(0)
  const id: Record<string, string> = {}
  for (const n of ['one', 'two', 'three', 'four']) id[n] = (await chip(page, n).getAttribute('data-tab-id'))!

  // (a) A tab dragged onto its own pane: an empty pane with the picker. Esc on a fresh picker cancels the split.
  await dragChip(page, chip(page, 'four'), zonePoint(page, 0, 'right'))
  await expect(page.getByTestId('split-zone-right')).toHaveAttribute('data-over', /true/)
  await expect(page.getByTestId('split-hint')).toContainText('then pick a tab')
  await page.mouse.up()
  const picker = pickerOf(page)
  await expect(picker).toBeVisible()
  await expect(page.locator(PANES)).toHaveCount(2)
  await expect(picker.locator('input')).toBeFocused()
  await expect(picker.getByTestId('pane-pick-new')).toBeVisible()
  await expect(picker.getByTestId('pane-pick')).toHaveCount(4) // not "four": it is on show
  await expect(picker.locator(`[data-tab="${id.four}"]`)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(page.locator(PANES)).toHaveCount(0)

  // Again, then pick with a click: both panes show, in a split group.
  await dragChip(page, chip(page, 'four'), zonePoint(page, 0, 'right'))
  await page.mouse.up()
  await expect(picker).toBeVisible()
  await picker.getByTestId('pane-pick').filter({ hasText: 'Page one' }).click()
  await expect(picker).toHaveCount(0)
  await expect(page.locator(PANES)).toHaveCount(2)
  await expect(page.locator(`${PANES}[data-slot="0"]`)).toHaveAttribute('data-tab', id.four!)
  await expect(page.locator(`${PANES}[data-slot="1"]`)).toHaveAttribute('data-tab', id.one!)
  await expect(page.getByTestId('split-group').locator('.bs-tab')).toHaveCount(2)

  // (b) 2x2 from the tab menu: Split down on the right pane, pick by typing + Enter; Split down on the left, pick by arrows.
  await menu(page, chip(page, 'one'), /^Split down/)
  await expect(picker).toBeVisible()
  await expect(picker.locator('input')).toBeFocused()
  await page.keyboard.type('two')
  await expect(picker.locator('[role="option"][aria-selected="true"]')).toHaveAttribute('data-tab', id.two!) // the first match is highlighted
  await page.keyboard.press('Enter')
  await expect(picker).toHaveCount(0)
  await expect(page.locator(PANES)).toHaveCount(3)
  await menu(page, chip(page, 'four'), /^Split down/)
  await expect(picker).toBeVisible()
  await page.keyboard.press('ArrowRight') // New tab -> first card
  await expect(picker.locator('[role="option"][aria-selected="true"]')).toHaveAttribute('data-tab', /./)
  await picker.getByTestId('pane-pick').filter({ hasText: 'Page three' }).click()
  await expect(page.locator(PANES)).toHaveCount(4)
  const tabs = await page.locator(PANES).evaluateAll((els) => els.map((e) => e.getAttribute('data-tab')!))
  expect([...tabs].sort()).toEqual(Object.values(id).sort())
  await c4Disabled(page)
  // The grid is a 2x2: two columns, two rows each.
  const b0 = await body(page)
  const boxes = await Promise.all([0, 1, 2, 3].map((n) => paneBox(page, n)))
  const xs = new Set(boxes.map((b) => Math.round(b.x))), ys = new Set(boxes.map((b) => Math.round(b.y)))
  expect(xs.size).toBe(2); expect(ys.size).toBe(2)
  expect(Math.abs(boxes[0]!.width - b0.width / 2)).toBeLessThan(4)
  await settle(page, '2x2', 4) // all four pages on their panes, each pane in a different quadrant

  // (c) Dividers: drag the column divider and a row divider, then double-click to reset.
  const colDiv = page.locator('[data-divider="col"]'), rowDiv = page.locator('[data-divider="row-0"]')
  await drag(page, '[data-divider="col"]', { x: b0.x + b0.width * 0.3 }, 0.25)
  const left = async () => (await paneBox(page, 0)).width / (await body(page)).width
  const wantX = Math.max(0.3, 340 / b0.width)
  await expect.poll(async () => Math.abs((await left()) - wantX)).toBeLessThan(0.03)
  await settle(page, 'after the column drag', 4)
  await drag(page, '[data-divider="row-0"]', { y: b0.y + b0.height * 0.35 })
  const top = async () => (await paneBox(page, 0)).height / (await body(page)).height
  const wantY = Math.max(0.35, 140 / b0.height)
  await expect.poll(async () => Math.abs((await top()) - wantY)).toBeLessThan(0.03)
  // the other column's rows did not move
  expect(Math.abs((await paneBox(page, 2)).height / b0.height - 0.5)).toBeLessThan(0.03)
  await settle(page, 'after the row drag', 4)
  await colDiv.dblclick(); await rowDiv.dblclick()
  await expect.poll(async () => Math.abs((await left()) - 0.5) + Math.abs((await top()) - 0.5)).toBeLessThan(0.04)
  await settle(page, 'after the resets', 4)
  // keyboard: arrows on a focused divider
  await colDiv.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await left())).toBeLessThan(0.48)
  await drag(page, '[data-divider="col"]', { x: b0.x + b0.width * 0.62 }, 0.25)
  await drag(page, '[data-divider="row-1"]', { y: b0.y + b0.height * 0.4 })
  await settle(page, 'before the reload', 4)

  // (e) A reload brings the same 2x2 back with its sizes (per Bot).
  const frac = async () => Promise.all([0, 1, 2, 3].map(async (n) => { const b = await paneBox(page, n), s = await body(page); return [(b.x - s.x) / s.width, (b.y - s.y) / s.height, b.width / s.width, b.height / s.height].map((v) => Math.round(v * 100) / 100) }))
  const before = await frac()
  const order = await page.locator(PANES).evaluateAll((els) => els.map((e) => e.getAttribute('data-tab')))
  await page.waitForTimeout(400)
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator(PANES)).toHaveCount(4)
  expect(await page.locator(PANES).evaluateAll((els) => els.map((e) => e.getAttribute('data-tab')))).toEqual(order)
  const after = await frac()
  after.forEach((r, i) => r.forEach((v, k) => expect(Math.abs(v - before[i]![k]!)).toBeLessThan(0.03)))
  await settle(page, 'after the reload', 4)

  // (d) Close panes with the X: 4 -> 3 -> 2 -> 1; the layout collapses and the tab stays open.
  const x = (n: number) => page.locator(`${PANES}[data-slot="${n}"] > .stage-item-head .pane-x`)
  for (const left of [3, 2]) {
    await page.locator(`${PANES}[data-slot="0"]`).hover()
    await x(0).click()
    await expect(page.locator(PANES)).toHaveCount(left)
    await expect(page.locator('.top-rail .bs-tab')).toHaveCount(5)
  }
  const two = await Promise.all([0, 1].map((n) => paneBox(page, n))), sb = await body(page)
  const filled = Math.abs(two[0]!.width + two[1]!.width - sb.width) < 4 || Math.abs(two[0]!.height + two[1]!.height - sb.height) < 4 // side by side or stacked, filling the Stage: no hole where a pane was
  expect(filled).toBe(true)
  await page.locator(`${PANES}[data-slot="0"]`).hover()
  await x(0).click()
  await expect(page.locator(PANES)).toHaveCount(0)
  await expect(page.locator('.stage-item:not(.kept)')).toHaveCount(1)
  await expect(page.locator('.top-rail .bs-tab')).toHaveCount(5)

  // An empty pane survives a reload (the picker comes back, nothing is stuck).
  await page.keyboard.press(`${MOD}+Alt+Backslash`)
  await expect(picker).toBeVisible()
  await page.waitForTimeout(400)
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(picker).toBeVisible()
  await expect(page.locator(PANES)).toHaveCount(2)
  await picker.locator('input').fill('')
  await page.getByRole('button', { name: 'Cancel split' }).click()
  await expect(picker).toHaveCount(0)
  await expect(page.locator(PANES)).toHaveCount(0)
  await showChat(page)
  void vp
})

/** At four panes both split items of a tab's menu are off, with the reason in place of the chord. */
async function c4Disabled(page: Page): Promise<void> {
  await chip(page, 'one').click({ button: 'right' })
  for (const n of ['Split right', 'Split down']) {
    const it = page.getByRole('menuitem', { name: new RegExp(`^${n}`) })
    await expect(it).toBeDisabled()
    await expect(it).toContainText('Up to 4 panes')
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

/** Every pane has a slim header with Close pane; a page's content starts exactly at the pane's edge; the focus mark is a thin rule; chips ellipsize and keep their icon. */
test('split grid polish: pane header + close, page fills the pane box, thin focus rule, tab chips', async ({ page }) => {
  test.setTimeout(300_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot[aria-label="Bot 01"]').click()
  const names = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
  for (const n of names) await openWeb(page, n)
  const chips = page.locator('.top-rail .bs-tab')
  const check = async (count: number) => {
    await expect(page.locator(PANES)).toHaveCount(count)
    await page.mouse.move(5, 5); await page.waitForTimeout(600)
    for (let n = 0; n < count; n++) {
      const pane = page.locator(`${PANES}[data-slot="${n}"]`)
      const head = pane.locator('> .stage-item-head'), x = head.locator('.pane-x')
      await expect(head).toBeVisible()
      await expect(x).toHaveAttribute('aria-label', 'Close pane')
      const [pb, hb, xb] = [await pane.boundingBox(), await head.boundingBox(), await x.boundingBox()]
      expect(xb!.x).toBeGreaterThanOrEqual(hb!.x); expect(xb!.x + xb!.width).toBeLessThanOrEqual(hb!.x + hb!.width + 0.5) // inside the header, never over the page
      expect(xb!.y + xb!.height).toBeLessThanOrEqual(hb!.y + hb!.height + 0.5)
      expect(Math.abs(hb!.y - pb!.y)).toBeLessThanOrEqual(1) // the header is the pane's top
      expect(Number(await x.evaluate((e) => getComputedStyle(e).opacity))).toBeGreaterThan(0.3) // findable without hovering
      // Focused: the rule is thin and no outline or shadow sits on the pane (a web page would paint over it).
      if (await pane.evaluate((e) => e.classList.contains('focused'))) {
        const rule = await head.evaluate((e) => parseFloat(getComputedStyle(e, '::before').height))
        expect(rule).toBeGreaterThan(0); expect(rule).toBeLessThanOrEqual(2)
        expect(await pane.evaluate((e) => [getComputedStyle(e).outlineStyle, getComputedStyle(e).boxShadow])).toEqual(['none', 'none'])
        expect(Number(await x.evaluate((e) => getComputedStyle(e).opacity))).toBeGreaterThan(0.7)
      }
      // The page: its view reaches the pane's right and bottom edges, and its guest viewport is the view (nothing clipped or shifted).
      const wv = pane.locator('webview')
      if (await wv.count()) {
        const vb = (await wv.boundingBox())!
        expect(Math.abs(vb.x + vb.width - (pb!.x + pb!.width))).toBeLessThanOrEqual(1)
        expect(Math.abs(vb.y + vb.height - (pb!.y + pb!.height))).toBeLessThanOrEqual(1)
        expect(vb.x - pb!.x).toBeLessThanOrEqual(1) // at most the 1px divider rule
        const inner = await wv.evaluate((e: any) => e.executeJavaScript('[innerWidth, innerHeight]'))
        expect(Math.abs(inner[0] - vb.width)).toBeLessThanOrEqual(1); expect(Math.abs(inner[1] - vb.height)).toBeLessThanOrEqual(1)
      }
    }
    // Hover shows Close at full strength; keyboard focus too.
    const last = page.locator(`${PANES}[data-slot="${count - 1}"]`)
    await last.locator('> .stage-item-head').hover()
    await expect.poll(() => last.locator('.pane-x').evaluate((e) => Number(getComputedStyle(e).opacity))).toBeGreaterThan(0.95)
    await last.locator('.pane-x').focus()
    await expect(last.locator('.pane-x')).toBeFocused()
    await page.mouse.move(5, 5)
    // Chips: ellipsis, an icon inside the chip, and a cut chip only at an edge the strip fades.
    // Let any smooth scroll-into-view finish (and its scroll event set the markers) before measuring.
    await expect.poll(async () => { const x = await page.locator('.top-rail .bs-scroll').evaluate((e) => e.scrollLeft); await page.waitForTimeout(150); return x === await page.locator('.top-rail .bs-scroll').evaluate((e) => e.scrollLeft) }).toBe(true)
    const scroll = (await page.locator('.top-rail .bs-scroll').boundingBox())!
    const cutL = await page.locator('.top-rail .bs-scroll[data-cut-l]').count(), cutR = await page.locator('.top-rail .bs-scroll[data-cut-r]').count()
    for (const c of await chips.all()) {
      const cb = await c.boundingBox()
      if (!cb) continue
      const t = c.locator('.bs-site, .bs-title').last()
      if (await t.count()) expect(await t.evaluate((e) => getComputedStyle(e).textOverflow)).toBe('ellipsis')
      const ib = await c.locator('.bs-ico').first().boundingBox()
      expect(ib!.width).toBeGreaterThanOrEqual(14)
      expect(ib!.x).toBeGreaterThanOrEqual(cb.x - 0.5); expect(ib!.x + ib!.width).toBeLessThanOrEqual(cb.x + cb.width + 0.5)
      const cut = cb.x < scroll.x - 0.5 || cb.x + cb.width > scroll.x + scroll.width + 0.5
      if (cut && cb.x < scroll.x - 0.5) expect(cutL).toBe(1)
      if (cut && cb.x + cb.width > scroll.x + scroll.width + 0.5) expect(cutR).toBe(1)
    }
  }
  await dragChip(page, chip(page, 'eight'), zonePoint(page, 0, 'right')); await page.mouse.up()
  await pickerOf(page).getByTestId('pane-pick').filter({ hasText: 'Page one' }).click()
  await check(2)
  await menu(page, chip(page, 'one'), /^Split down/)
  await pickerOf(page).getByTestId('pane-pick').filter({ hasText: 'Page two' }).click()
  await check(3)
  await menu(page, chip(page, 'eight'), /^Split down/)
  await pickerOf(page).getByTestId('pane-pick').filter({ hasText: 'Page three' }).click()
  await check(4)
})

// Screenshots for review (SPLIT_GRID_SHOTS=1): the picker beside a filled pane, and a 2x2 of four kinds of tab.
test('split grid screenshots', async ({ page, theme }) => {
  test.skip(!process.env.SPLIT_GRID_SHOTS, 'screenshots only on request')
  test.setTimeout(300_000)
  const out = (n: string) => `/tmp/claude-1001/split-grid/${n}-${theme}.png`
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot[aria-label="Bot 01"]').click()
  await expect(page.locator('.cs-chat')).toBeVisible()
  await page.keyboard.press(`${MOD}+t`)
  await page.getByTestId('newtab').getByRole('combobox').fill('extra-1')
  await page.getByTestId('newtab').getByRole('option').filter({ hasText: 'extra-1.md' }).click()
  await expect(page.locator('.stage-item[data-kind="file"]:not(.kept)')).toBeVisible()
  await openWeb(page, 'one'); await openWeb(page, 'two')
  await page.keyboard.press(`${MOD}+Shift+i`)
  await page.locator('.stage-item[data-kind="pane"]:not(.kept)').waitFor()
  await openNewTab(page); await page.getByTestId('ntp-more-library').click()
  await expect(page.locator('.stage-item[data-kind="pane"]:not(.kept) .stage-panel').first()).toBeVisible()
  // A Bot's own page, seeded into the stored Stage (a real one needs the Bot's browser).
  const bot = (await page.locator('.stage-item[data-kind="pane"]:not(.kept)').getAttribute('data-bot'))!
  await page.evaluate((b) => {
    const k = Object.keys(localStorage).find((x) => x.startsWith('boathouse.stage'))!
    const s = JSON.parse(localStorage.getItem(k)!)
    s.items.push({ id: `browser:${b}:shot`, kind: 'browser', ref: 'shot', botId: b, title: 'Bot 01 browser' })
    localStorage.setItem(k, JSON.stringify(s))
  }, bot)
  await page.waitForTimeout(500)
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(page.locator('.top-rail .bs-tab').first()).toBeVisible()
  const front = page.locator('.top-rail .bs-tab.on')
  await dragChip(page, front, zonePoint(page, 0, 'right'))
  await page.screenshot({ path: out('drop') })
  await page.mouse.up()
  await expect(pickerOf(page)).toBeVisible()
  await page.mouse.move(5, 5)
  await page.waitForTimeout(600)
  await page.screenshot({ path: out('picker') })
  await pickerOf(page).getByTestId('pane-pick').filter({ hasText: 'Page one' }).click()
  const chips = page.locator('.top-rail .bs-tab')
  await menu(page, chips.filter({ hasText: 'Page one' }), /^Split down/)
  await pickerOf(page).getByTestId('pane-pick').filter({ hasText: 'Details' }).click()
  await menu(page, chips.filter({ hasText: 'Library' }), /^Split down/)
  await pickerOf(page).getByTestId('pane-pick').filter({ hasText: 'extra-1' }).click()
  await expect(page.locator(PANES)).toHaveCount(4)
  await page.mouse.move(5, 5)
  await page.waitForTimeout(1500)
  await page.screenshot({ path: out('grid-2x2') })
})
