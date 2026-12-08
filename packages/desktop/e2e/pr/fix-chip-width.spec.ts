import http from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '../fixtures'
import { openNewTab, openStagePanel } from '../stage'

// Inactive chips show the page's own title (as Chrome does, never a brand) while the strip has room; they shrink to a 128px floor (the tail fades) as it runs out, then the strip scrolls. Fixture pages on *.localhost (loopback); each host's document title is its host label.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/chip-width'
let srv: http.Server, port = 0
test.beforeAll(async () => {
  srv = http.createServer((q, res) => { const host = (q.headers.host ?? '').replace(/:\d+$/, ''); res.setHeader('content-type', 'text/html'); res.end(`<title>${host}</title><body style="margin:0;background:#fff"><h1>page</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as { port: number }).port
})
test.afterAll(() => { srv.close() })

test('inactive chips show their full names while there is room, then hold a 128px floor and scroll', async ({ page, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the full-width strip')
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const rail = page.locator('.top-rail')
  const open = async (host: string) => { await openNewTab(page); const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill(`http://${host}.localhost:${port}/`); await f.press('Enter'); await expect(rail.locator('.bs-tab.on')).toBeVisible(); await expect(page.getByTestId('newtab')).toHaveCount(0) }
  for (const h of ['youtube', 'github', 'linkedin']) await open(h) // three, not four: Open (after the last chip) takes more room than the old + did
  await page.mouse.move(400, 500); await page.waitForTimeout(400)
  const idle = rail.locator('.bs-tab:not(.on)')
  await expect(idle).toHaveCount(2)
  const names = await idle.locator('.bs-title').allInnerTexts()
  expect(names).toEqual(['youtube.localhost', 'github.localhost']) // the page titles, unmodified: no brand, no ellipsis
  for (const t of await idle.locator('.bs-title').all()) {
    expect(await t.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true) // fits
    expect(await t.evaluate((e) => getComputedStyle(e).maskImage || getComputedStyle(e).webkitMaskImage || 'none'), 'a name that fits has no fade').toBe('none')
  }
  await expect(idle.locator('.bs-site')).toHaveCount(0)
  for (const c of await idle.all()) expect((await c.boundingBox())!.width).toBeLessThanOrEqual(160)
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-three-chips-${theme}.png` })
  // many more tabs: chips keep a 128px floor (a title stays readable) and the strip scrolls instead of shrinking them to a favicon; the chevron lists them
  for (const h of ['figma', 'linear', 'canvas', 'calendar', 'drive', 'docs', 'maps', 'reddit', 'twitter', 'paypal', 'tiktok', 'wikipedia']) await open(h)
  const widths = await rail.locator('.bs-tab:not(.on)').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width))
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(127.5)
  expect(await rail.locator('.bs-scroll').evaluate((e) => e.scrollWidth > e.clientWidth + 1), '15 chips at 128px or more overflow the strip, which scrolls').toBe(true)
  await expect(rail.getByRole('button', { name: 'All tabs' })).toHaveCount(0) // no overflow chevron (the strip scrolls)
})

test('every tab kind keeps its label out of the × slot: new tab, file, subagent, code (job log), page', async ({ page, env, theme, size: vp }) => {
  test.skip(vp.width < 1000, 'the full-width strip')
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const auth = { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }
  const id = env.throwaway
  const long = 'A very long title that has to truncate before the close button'
  for (const t of [{ id: 'cw-sub', agentId: id, kind: 'subagent', title: long, status: 'running', worker: 'cw-sub', result: 'x', startedAt: Date.now() - 3000 }, { id: 'cw-sh', agentId: id, kind: 'shell', title: long, status: 'running', startedAt: Date.now() - 2000 }]) execFileSync('sqlite3', [join(env.root, 'data', 'server.db'), `INSERT OR REPLACE INTO tasks(id, agent_id, data) VALUES('${t.id}', '${id}', '${JSON.stringify(t)}')`])
  await fetch(`${env.url}/api/files`, { method: 'POST', headers: auth, body: JSON.stringify({ agentId: id, name: `${long}.md`, text: '# x' }) })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator(`.rail-bot[data-id="${id}"]`).click()
  const rail = page.locator('.top-rail')
  // a subagent tab and a job-log (code) tab
  await openStagePanel(page, 'Details')
  await page.locator('.stage-panel').getByTestId('subagent-card').filter({ hasText: long.slice(0, 20) }).first().getByRole('button', { name: new RegExp(long.slice(0, 20)) }).click() // subagents are cards in Details (no separate Subagents row)
  await expect(rail.locator('.bs-tab[data-kind="subagent"]')).toHaveCount(1)
  await openStagePanel(page, 'Computer')
  await page.locator('[data-session="cw-sh"]').click()
  // a file, from the New tab's Library
  await openNewTab(page)
  const nt = page.getByTestId('newtab')
  await nt.getByRole('combobox').fill('A very long')
  await nt.getByRole('option').filter({ hasText: 'A very long title' }).filter({ hasNotText: 'Search' }).first().click()
  // a page and a New tab
  await openNewTab(page)
  const f = nt.getByRole('combobox'); await f.fill(`http://youtube.localhost:${port}/`); await f.press('Enter')
  await openNewTab(page)
  await page.mouse.move(400, 500)
  const kinds = await rail.locator('.bs-tab').evaluateAll((els) => els.map((e) => e.getAttribute('data-kind')))
  for (const k of ['subagent', 'viewer', 'web', 'newtab']) expect(kinds, k).toContain(k)
  for (const chip of await rail.locator('.bs-tab').all()) {
    await chip.hover()
    const kind = await chip.getAttribute('data-kind')
    const cb = (await chip.boundingBox())!, x = await chip.locator('.bs-x').boundingBox()
    if (!x || x.width < 1) { expect(cb.width, `${kind} chip without a × is a favicon`).toBeLessThan(64); continue }
    expect(x.width, kind ?? '').toBeLessThanOrEqual(20.5)
    for (const lab of await chip.locator('.bs-title:visible').all()) { const lb = (await lab.boundingBox())!; expect(lb.x + lb.width, `${kind}: the label ends before the ×`).toBeLessThanOrEqual(x.x + 0.5) }
    expect(cb.x + cb.width - (x.x + x.width), `${kind}: the × is inside the chip`).toBeGreaterThanOrEqual(0)
  }
  await page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-all-kinds-${theme}.png` })
})
