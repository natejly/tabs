import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { openNewTab } from '../stage'

// Chrome-style tabs: the active tab is joined to the page, the first tab lines up with the panel under it, no overflow chevron (the strip scrolls), and the vertical More sits right after the Bot pill.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/chrome-tabs'
let srv: http.Server, port = 0
test.beforeAll(async () => {
  srv = http.createServer((q, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>${(q.headers.host ?? '').split('.')[0]} page</title><body style="margin:0;background:#fff"><h1>page</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as { port: number }).port
})
test.afterAll(() => { srv.close() })

const HOSTS = ['youtube', 'github', 'linear', 'figma', 'calendar', 'drive', 'docs', 'maps', 'reddit', 'paypal', 'tiktok', 'wikipedia', 'notion', 'slack']

async function setup(page: import('@playwright/test').Page, n: number) {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const rail = page.locator('.top-rail')
  for (const host of HOSTS.slice(0, n)) {
    await openNewTab(page)
    const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`http://${host}.localhost:${port}/`); await f.press('Enter')
    await expect(rail.locator('.bs-tab.on')).toBeVisible(); await expect(page.getByTestId('newtab')).toHaveCount(0)
  }
  await page.mouse.move(700, 500); await page.waitForTimeout(500)
  return rail
}
const left = (page: import('@playwright/test').Page, sel: string) => page.locator(sel).first().evaluate((e) => e.getBoundingClientRect().left)
const setSide = async (page: import('@playwright/test').Page, env: { url: string; token: string }, side: 'left' | 'right') => {
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const cur = await (await fetch(`${env.url}/api/settings`, { headers: auth })).json()
  await fetch(`${env.url}/api/settings`, { method: 'PUT', headers: auth, body: JSON.stringify({ ...cur, stageSide: side }) })
  await expect(page.locator('.top-rail')).toHaveAttribute('data-side', side)
}

test('no overflow chevron; tabs scroll sideways and every tab stays reachable', async ({ page, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the full-width strip')
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const rail = await setup(page, HOSTS.length)
  await expect(rail.getByRole('button', { name: 'All tabs' })).toHaveCount(0)
  await expect(rail.locator('.bs-more')).toHaveCount(0)
  const sc = rail.locator('.bs-scroll')
  expect(await sc.evaluate((e) => e.scrollWidth > e.clientWidth + 1), 'the tabs overflow').toBe(true)
  const widths = await rail.locator('.bs-tab:not(.on)').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(127.5) // shrunk to the floor, not to an icon
  // the wheel scrolls the strip, and both ends can be reached
  const box = (await sc.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 20)
  await page.mouse.wheel(0, 4000); await page.waitForTimeout(300)
  expect(await sc.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0)
  await page.mouse.wheel(0, -8000); await page.waitForTimeout(300)
  expect(await sc.evaluate((e) => e.scrollLeft)).toBe(0)
  const first = rail.locator('.bs-tab').first(), lastTab = rail.locator('.bs-tab').last()
  await first.click(); await expect(first).toHaveClass(/\bon\b/)
  await lastTab.scrollIntoViewIfNeeded(); await lastTab.click(); await expect(lastTab).toHaveClass(/\bon\b/)
  const b = (await lastTab.boundingBox())!, s = (await sc.boundingBox())!
  expect(b.x).toBeGreaterThanOrEqual(s.x - 1); expect(b.x + b.width).toBeLessThanOrEqual(s.x + s.width + 1) // the active tab is scrolled fully into view
  await page.screenshot({ path: `${SHOTS}/many-split-${theme}.png`, clip: { x: 0, y: 0, width: vp.width, height: 140 } })
  await page.locator('.tr-layout[data-layout-btn="full"]').click(); await page.waitForTimeout(700)
  await page.screenshot({ path: `${SHOTS}/many-full-${theme}.png`, clip: { x: 0, y: 0, width: vp.width, height: 140 } })
})

test('first tab lines up with the panel below (Split right and left, Full); the active tab joins the page', async ({ page, env, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the full-width strip')
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const rail = await setup(page, 3)
  const clip = { x: 0, y: 0, width: vp.width, height: 140 }
  const aligned = async (what: string, panelSel = '.stage') => {
    const t = await left(page, '.top-rail .bs-tab'), p = await left(page, panelSel)
    expect(Math.abs(t - p), `${what}: first tab left ${t} vs panel left ${p}`).toBeLessThanOrEqual(1)
  }
  const joined = async () => { // the active tab reaches the panel's top edge with the same surface, no border at its foot
    const on = rail.locator('.bs-list > .bs-tab.on').first()
    const [tb, sb, cs] = [await on.boundingBox(), await page.locator('.stage').first().boundingBox(), await on.evaluate((e) => { const c = getComputedStyle(e); return { bg: c.backgroundColor, bb: c.borderBottomWidth, rt: c.borderTopLeftRadius, mb: c.marginBottom } })]
    expect(tb!.y + tb!.height).toBeGreaterThanOrEqual(sb!.y - 0.5) // no gap to the page
    expect(cs.bb).toBe('0px'); expect(parseFloat(cs.rt)).toBeGreaterThanOrEqual(8)
    const stageBg = await page.locator('.stage').first().evaluate((e) => getComputedStyle(e).backgroundColor)
    expect(cs.bg).toBe(stageBg) // one surface
    expect(parseFloat(await on.evaluate((e) => getComputedStyle(e, '::before').width))).toBeGreaterThan(0) // the flare
  }
  // Split, chat on the left: the first tab sits on the Stage's left edge
  await aligned('split, stage right'); await joined()
  await page.screenshot({ path: `${SHOTS}/three-split-${theme}.png`, clip })
  // Split, stage on the left: on macOS the lights and sidebar toggle take the first 35px of the window row, so the tab clears the toggle instead
  await setSide(page, env, 'left'); await page.waitForTimeout(500)
  const toggleR = await page.locator('.rail-reveal').evaluate((e) => e.getBoundingClientRect().right)
  const t1 = await left(page, '.top-rail .bs-tab'), p1 = await left(page, '.stage')
  const mac = await page.evaluate(() => document.documentElement.hasAttribute('data-mac'))
  if (mac) expect(t1).toBeGreaterThanOrEqual(toggleR); else expect(Math.abs(t1 - p1)).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `${SHOTS}/three-split-left-${theme}.png`, clip })
  await page.evaluate(() => document.documentElement.removeAttribute('data-mac')) // no traffic lights: the tab is flush with the panel
  await page.waitForTimeout(200); await aligned('split, stage left (no lights)')
  await page.screenshot({ path: `${SHOTS}/three-split-left-nolights-${theme}.png`, clip })
  await page.evaluate((m) => document.documentElement.toggleAttribute('data-mac', m), mac)
  await setSide(page, env, 'right')
  // Full: the stage fills the panel
  await page.locator('.tr-layout[data-layout-btn="full"]').click(); await page.waitForTimeout(700)
  const tf = await left(page, '.top-rail .bs-tab'), pf = await left(page, '.main')
  if (mac) expect(tf).toBeGreaterThanOrEqual(toggleR); else expect(Math.abs(tf - (pf + 1))).toBeLessThanOrEqual(1)
  await joined()
  await page.screenshot({ path: `${SHOTS}/three-full-${theme}.png`, clip })
  await page.evaluate(() => document.documentElement.removeAttribute('data-mac')); await page.waitForTimeout(200)
  const tf2 = await left(page, '.top-rail .bs-tab'), pf2 = await left(page, '.stage')
  expect(Math.abs(tf2 - pf2), `full, no lights: first tab ${tf2} vs panel ${pf2}`).toBeLessThanOrEqual(1)
  await page.screenshot({ path: `${SHOTS}/three-full-nolights-${theme}.png`, clip })
  await page.evaluate((m) => document.documentElement.toggleAttribute('data-mac', m), mac)
})

test('the vertical More sits right after the Bot pill, in Split and in Full', async ({ page, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the full-width strip')
  test.setTimeout(120_000)
  const rail = await setup(page, 1)
  const more = rail.getByRole('button', { name: 'More', exact: true })
  const pill = rail.locator('.chat-id').first()
  const near = async (what: string) => {
    await expect(more).toBeVisible()
    const m = (await more.boundingBox())!, p = (await pill.boundingBox())!
    expect(m.x - (p.x + p.width), `${what}: gap between pill and More`).toBeLessThanOrEqual(8); expect(m.x).toBeGreaterThanOrEqual(p.x + p.width - 1)
    expect(Math.abs(m.y + m.height / 2 - (p.y + p.height / 2))).toBeLessThanOrEqual(2)
    expect(await more.locator('svg path').first().getAttribute('d')).toBe('M8 3.5h.01M8 8h.01M8 12.5h.01') // ⋮
    await more.click(); await expect(page.getByRole('menuitem', { name: 'Find in page' })).toBeVisible(); await page.keyboard.press('Escape')
  }
  await near('split')
  await page.locator('.tr-layout[data-layout-btn="full"]').click(); await page.waitForTimeout(700)
  await near('full')
  await page.screenshot({ path: `${SHOTS}/more-full-${theme}.png`, clip: { x: vp.width - 400, y: 0, width: 400, height: 100 } })
})

test('a split group is one joined pill and joins the page while one of its chips is in front; the first tab can be the active one', async ({ page, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the full-width strip')
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  const rail = await setup(page, 3)
  const clip = { x: 0, y: 0, width: vp.width, height: 140 }
  await rail.locator('.bs-tab').first().click(); await page.mouse.move(700, 500); await page.waitForTimeout(400)
  await expect(rail.locator('.bs-tab').first()).toHaveClass(/\bon\b/)
  const t = (await rail.locator('.bs-tab').first().boundingBox())!, s = (await page.locator('.stage').first().boundingBox())!
  expect(Math.abs(t.x - s.x)).toBeLessThanOrEqual(1) // active first tab: flush, square foot
  await page.screenshot({ path: `${SHOTS}/first-active-${theme}.png`, clip })
  await rail.locator('.bs-tab').nth(1).hover(); await page.waitForTimeout(250)
  await page.screenshot({ path: `${SHOTS}/hover-${theme}.png`, clip })
  await rail.locator('.bs-tab').nth(2).click({ button: 'right' })
  await page.getByRole('button', { name: 'Split with current tab' }).or(page.getByRole('menuitem', { name: 'Split with current tab' })).first().click()
  const group = rail.getByTestId('split-group')
  await expect(group).toBeVisible(); await page.mouse.move(700, 500); await page.waitForTimeout(500)
  await expect(group).toHaveAttribute('data-on', 'true')
  const g = (await group.boundingBox())!
  expect(g.y + g.height).toBeGreaterThanOrEqual(s.y - 0.5) // joined to the page like an active tab
  expect(await group.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(await page.locator('.stage').first().evaluate((e) => getComputedStyle(e).backgroundColor))
  await page.screenshot({ path: `${SHOTS}/split-group-on-${theme}.png`, clip })
  const other = rail.locator('.bs-list > .bs-tab').first()
  await other.click(); await page.mouse.move(700, 500); await page.waitForTimeout(500)
  await expect(group).not.toHaveAttribute('data-on', 'true')
  await page.screenshot({ path: `${SHOTS}/split-group-off-${theme}.png`, clip })
})
