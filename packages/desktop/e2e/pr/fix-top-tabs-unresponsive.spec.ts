import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Page } from '@playwright/test'
import { expect, setMainSize, test } from '../fixtures'
import { gotoUrl, openNewTab, setLayout } from '../stage'

// The top tabs stopped answering: they sat inside the title bar's drag area, so the system took the press as a window drag and the page never saw it.
// CDP input skips that hit test (a Playwright click on a dead tab works), so these tests rebuild the window's drag mask the way Chromium does: every visible element's
// -webkit-app-region box, unclipped, in tree order, the later one winning.
let srv: Server, base = ''
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const n = (req.url ?? '/').slice(1); res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>${n}</title><body>${n}${n === 'Ticker' ? '<script>let i = 0; setInterval(() => { document.title = "Ticker " + i++ }, 20)</script>' : ''}`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`
})
test.afterAll(() => { srv.close() })

const tabs = (page: Page) => page.locator('.top-rail .bs-tab[data-tab-id]')
const named = (page: Page, n: string) => tabs(page).filter({ hasText: n }).first()
const nums = (n: number) => Array.from({ length: n }, (_, i) => `Page-${i + 1}`)

async function open(page: Page, names: string[]): Promise<void> {
  if (!(await tabs(page).count())) await page.locator('.rail .rail-bot').first().click()
  for (const n of names) { await openNewTab(page); await gotoUrl(page, `${base}/${n}`); await expect(named(page, n)).toBeVisible({ timeout: 20_000 }) }
}
const width = async (env: { app: Parameters<typeof setMainSize>[0] }, page: Page, w: number) => { await setMainSize(env.app, page, w, 900); await expect.poll(() => page.evaluate(() => innerWidth)).toBe(w) }
const settled = (page: Page) => page.waitForTimeout(600) // a slide is 160 ms

/** What the window's drag mask says: `dead` = visible parts of tabs and group chips that drag the window; `holes` = places beside a strip that its tabs keep from dragging; `bar` = whether the empty bar drags: above the tabs, and between the strip's last button and the layout buttons when there is room. */
const mask = (page: Page) => page.evaluate(() => {
  const regions: { drag: boolean; r: DOMRect; el: Element }[] = []
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el), m = cs.getPropertyValue('-webkit-app-region') || cs.getPropertyValue('app-region')
    if ((m !== 'drag' && m !== 'no-drag') || cs.visibility !== 'visible' || cs.display === 'contents') continue
    const r = el.getBoundingClientRect()
    if (r.width && r.height) regions.push({ drag: m === 'drag', r, el })
  }
  const at = (x: number, y: number) => { let g: (typeof regions)[number] | undefined; for (const c of regions) if (x >= c.r.left && x < c.r.right && y >= c.r.top && y < c.r.bottom) g = c; return g }
  const dead: string[] = [], holes: string[] = []
  for (const el of document.querySelectorAll<HTMLElement>('.top-rail :is(.bs-tab[data-tab-id], .bs-gh)')) {
    if (getComputedStyle(el).visibility !== 'visible') continue
    const r = el.getBoundingClientRect(), v = el.closest('.bs-scroll, .bs-bot-list')!.getBoundingClientRect()
    const l = Math.max(r.left, v.left), w = Math.min(r.right, v.right) - l
    if (w < 6) continue
    const bad = [0.02, 0.25, 0.5, 0.75, 0.98].filter((f) => at(l + w * f, r.top + r.height / 2)?.drag).length
    if (bad) dead.push(`${el.textContent}: ${bad} of 5 points`)
  }
  for (let y = 2; y < 40; y += 4) for (let x = 2; x < innerWidth; x += 4) {
    const g = at(x, y), box = g && !g.drag && g.el.closest('.bs-scroll, .bs-bot-list')
    if (!box) continue
    const b = box.getBoundingClientRect()
    if (x < b.left || x >= b.right) holes.push(`${x},${y}`)
  }
  const s = document.querySelector('.top-rail .bs-scroll')!.getBoundingClientRect()
  const last = Math.max(...[...document.querySelectorAll('.top-rail .bs > button')].map((b) => b.getBoundingClientRect().right)), right = document.querySelector('.top-rail .tr-right')!.getBoundingClientRect().left
  return { dead, holes, bar: { above: !!at(s.left + 60, 2)?.drag, after: right - last < 12 || !!at((last + right) / 2, 20)?.drag }, room: right - last }
})
const fine = { dead: [], holes: [], bar: { above: true, after: true } }

test('every visible tab and group name answers a press, wherever the strip goes', async ({ page, env }) => {
  test.setTimeout(240_000)
  await width(env, page, 1600)
  await open(page, nums(2))
  await setLayout(page, 'split')
  expect((await mask(page)).room, 'empty bar beside two tabs').toBeGreaterThan(100)
  const check = async (what: string) => { await settled(page); expect.soft(await mask(page), what).toMatchObject(fine) }
  // Slides are skipped after a key, so every step below follows a press.
  await named(page, 'Page-2').click(); await page.mouse.move(700, 500); await check('two tabs')
  await open(page, nums(6).slice(2)); await width(env, page, 1100)
  await named(page, 'Page-2').click(); await page.mouse.move(700, 500); await check('at rest')
  for (const w of [1600, 1250, 1700]) { await width(env, page, w); await check(`window ${w} px wide`) }
  for (let w = 1700; w >= 1200; w -= 50) { await setMainSize(env.app, page, w, 900); await page.waitForTimeout(16) }
  await check('window narrowed in steps')
  for (const l of ['full', 'split', 'full', 'split'] as const) { await setLayout(page, l); await page.mouse.move(700, 500); await check(`${l} layout`) }
  for (const s of ['hidden', 'shown']) { await page.locator('.rail-reveal').click(); await page.mouse.move(700, 500); await check(`sidebar ${s}`) }
  for (const dx of [150, -200]) {
    const d = (await page.getByRole('separator', { name: 'Resize Stage' }).boundingBox())!, x = d.x + d.width / 2
    await page.mouse.move(x, 400); await page.mouse.down(); await page.mouse.move(x + dx, 400, { steps: 12 }); await page.mouse.up()
    await check(`divider ${dx} px`)
  }

  await named(page, 'Page-1').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add tab to new group' }).click()
  await page.getByLabel('Group name').fill('Research'); await page.keyboard.press('Escape')
  const chip = page.locator('.top-rail .bs-gh')
  await expect(chip).toHaveText('Research'); await named(page, 'Page-3').click()
  await check('a tab group')
  await chip.click(); await expect(chip).toHaveAttribute('aria-expanded', 'false'); await check('a collapsed group')
  await chip.click(); await expect(chip).toHaveAttribute('aria-expanded', 'true')

  // The tabs after a closed one slide over: they answer where they land.
  for (const n of ['Page-4', 'Page-5']) {
    await named(page, n).click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Close tab', exact: true }).click()
    await expect(tabs(page).filter({ hasText: n })).toHaveCount(0); await page.mouse.move(700, 500); await check(`${n} closed from its menu`)
  }

  // More tabs than fit: the ones scrolled out leave the bar beside the strip to the window.
  await open(page, nums(22).slice(6))
  const strip = page.locator('.top-rail .bs-scroll')
  await expect.poll(() => strip.evaluate((s) => s.scrollWidth > s.clientWidth)).toBe(true)
  for (const at of ['start', 'end']) { await strip.evaluate((s, a) => { s.scrollLeft = a === 'end' ? s.scrollWidth : 0 }, at); await check(`20 tabs, scrolled to the ${at}`) }
})

test('macOS full screen: a press at the very top of the screen is the tab under it', async ({ page, env }) => {
  await width(env, page, 1600)
  // The two real dividers: the first Bot's own browser is a tab, and one of your pages is handed to the second Bot, so one sits before their tabs (.bs-bot) and one between them (.bs-bot-list).
  await page.locator('.rail .rail-bot').nth(1).waitFor()
  const other = await page.evaluate(() => {
    const [a, b] = [...document.querySelectorAll<HTMLElement>('.rail .rail-bot')].map((e) => e.dataset.id!)
    localStorage.setItem('boathouse.stage', JSON.stringify({ v: 3, items: [{ kind: 'browser', ref: a, botId: a, title: 'Browser' }], current: null, split: null, half: 0.5, shown: true, ratio: 0.58, mru: [] }))
    return b!
  })
  await page.reload(); await page.locator('.rail').waitFor(); await page.locator('.rail .rail-bot').first().click()
  await open(page, nums(3))
  const guest = () => env.app.evaluate(({ webContents }) => webContents.getAllWebContents().find((w) => w.getType() === 'webview' && w.getURL().endsWith('/Page-3'))?.id ?? null)
  await expect.poll(guest).not.toBeNull()
  await page.evaluate(([b, g]) => window.desktop.botweb!.handTab(b as string, g as number), [other, await guest()] as const)
  await expect(page.locator('.top-rail .bs-bot-list > .bs-sep')).toHaveCount(1)
  await expect(page.locator('.top-rail .bs-bot > .bs-sep')).toHaveCount(1)
  await settled(page)
  // One frame for all of them: the row, the strip, a tab, a Bot's tab and the dividers.
  const tops = () => page.evaluate(() => Object.fromEntries(Object.entries({ row: '.top-rail', strip: '.top-rail .bs-scroll', tab: '.top-rail .bs-list .bs-tab', theirs: '.top-rail .bs-bot-list .bs-tab', before: '.top-rail .bs-bot > .bs-sep', between: '.top-rail .bs-bot-list > .bs-sep' }).map(([k, q]) => [k, document.querySelector(q)!.getBoundingClientRect().y])))
  const before = await tops()
  await page.evaluate(() => document.documentElement.classList.add('native-fs')) // what main's full screen message sets; a real Space would take the screen
  await settled(page)
  expect((await mask(page)).dead).toEqual([])
  const b = (await named(page, 'Page-1').boundingBox())!, after = await tops()
  expect(b.y, 'the tab starts below the top of the screen').toBeGreaterThan(3)
  const still = (t: Record<string, number>) => ({ tab: t.tab, theirs: t.theirs, before: t.before, between: t.between })
  expect(still(after), `no tab and no divider moved (before ${JSON.stringify(before)}, after ${JSON.stringify(after)})`).toEqual(still(before))
  await page.mouse.click(b.x + 20, 1)
  await expect(named(page, 'Page-1')).toHaveClass(/\bon\b/)
  await page.evaluate(() => document.documentElement.classList.remove('native-fs'))
})

test('a busy page title does not throw the tabs out of the strip', async ({ page, env }) => {
  test.setTimeout(120_000)
  await width(env, page, 1600)
  await open(page, [...nums(4), 'Ticker'])
  await setLayout(page, 'split')
  await named(page, 'Page-1').click()
  await page.evaluate(() => {
    const w = window as unknown as { far: number }, anim = Element.prototype.animate; w.far = 0
    Element.prototype.animate = function (...a) { const x = /^translateX\((.+)px\)$/.exec(String((a[0] as Keyframe[] | null)?.[0]?.transform ?? '')); if (x && this.matches('.bs-tab')) w.far = Math.max(w.far, Math.abs(Number(x[1]))); return anim.apply(this, a) }
  })
  const d = (await page.getByRole('separator', { name: 'Resize Stage' }).boundingBox())!, x = d.x + d.width / 2
  await page.mouse.move(x, 400); await page.mouse.down(); await page.mouse.move(x - 160, 400, { steps: 16 }); await page.mouse.up()
  for (let w = 1600; w >= 1200; w -= 25) { await setMainSize(env.app, page, w, 900); await page.waitForTimeout(16) }
  await settled(page)
  await named(page, 'Page-2').click({ button: 'right' }); await page.getByRole('menuitem', { name: 'Close tab', exact: true }).click() // the tabs after it slide
  await settled(page)
  // The title keeps changing, so the strip keeps rendering: a slide that fed on itself never came back.
  for (let i = 0; i < 10; i++) { expect(await tabs(page).evaluateAll((els) => els.filter((e) => getComputedStyle(e).transform !== 'none').length), 'tabs out of place').toBe(0); await page.waitForTimeout(150) }
  expect(await page.evaluate(() => (window as unknown as { far: number }).far), 'the farthest a tab started its slide').toBeLessThan(1600)
})

test('a press on a tab right after closing a pane lands', async ({ page, env }) => {
  test.setTimeout(120_000)
  await width(env, page, 1600)
  await open(page, nums(4))
  await setLayout(page, 'full')
  for (const wait of [0, 20, 60]) {
    await named(page, 'Page-4').click()
    await named(page, 'Page-3').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Split with current tab' }).click()
    await expect(page.getByTestId('split-group')).toBeVisible(); await settled(page)
    const to = (await named(page, 'Page-1').boundingBox())!, x = (await page.getByTestId('pane-close').last().boundingBox())!
    await page.mouse.click(x.x + x.width / 2, x.y + x.height / 2)
    if (wait) await page.waitForTimeout(wait)
    await page.mouse.click(to.x + 20, to.y + to.height / 2) // raw: a locator click waits and tries again
    await expect(named(page, 'Page-1'), `${wait} ms after`).toHaveClass(/\bon\b/, { timeout: 2000 })
    await expect(page.getByTestId('split-group')).toHaveCount(0)
  }
})

test('a dragged tab lands where it is let go, even the moment it enters its new place', async ({ page, env }) => {
  await width(env, page, 1600)
  await open(page, nums(4))
  // The system asks on entering an element, and on Linux not again until the pointer moves: a no there is a refused drop. (CDP's drags always ask twice, so the drags below cannot show it.)
  const takes = await page.evaluate(() => ['.bs-tab .bs-title', '.bs-tab .bs-x', '.bs-scroll'].map((sel) => { const dt = new DataTransfer(); dt.setData('application/x-boathouse-tab', 'x'); return !document.querySelector(`.top-rail ${sel}`)!.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })) }))
  expect(takes, 'a tab, its x and the strip take a tab on entering').toEqual([true, true, true])
  await page.reload(); await page.locator('.rail').waitFor()
  const order = () => tabs(page).locator('.bs-title').allTextContents()
  for (const [from, to, side, want] of [['Page-1', 'Page-3', 0.8, ['Page-2', 'Page-3', 'Page-1', 'Page-4']], ['Page-4', 'Page-2', 0.2, ['Page-4', 'Page-2', 'Page-3', 'Page-1']]] as const) {
    const a = (await named(page, from).boundingBox())!, b = (await named(page, to).boundingBox())!, y = a.y + a.height / 2
    await page.mouse.move(a.x + 30, y); await page.mouse.down(); await page.mouse.move(a.x + 45, y, { steps: 3 })
    await page.mouse.move(b.x + b.width * side, y) // one jump: the tab is entered, and the pointer never moves inside it
    await page.mouse.up()
    await expect.poll(order, { message: `${from} dropped on ${to}` }).toEqual(want)
    await settled(page)
  }
})
