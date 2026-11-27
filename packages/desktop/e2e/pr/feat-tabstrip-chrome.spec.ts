import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// The tab strip: chips never move when another is clicked (any number of tabs, hover, a favicon that is still loading, a tab with no Back/Forward), Chrome-style chips.
// 127.0.0.1 fixture pages and a Library markdown file only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/tabstrip-chrome'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/favicon.ico') { setTimeout(() => { res.setHeader('content-type', 'image/png'); res.end(PNG) }, 700); return } // still loading while the chips are measured
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Fixture ${p.slice(1)}</title><link rel="icon" href="/favicon.ico?${p.slice(1)}"><body style="margin:0;background:#cfe;font:20px sans-serif"><h1>${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('chips stay put when another is clicked; Chrome-style chips', async ({ page, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${name}.png`, clip: { x: 0, y: 0, width: vp.width, height: 90 } })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot[aria-label="Bot 01"]').click() // the Bot that owns the seeded Library files
  await expect(page.locator('.cs-chat')).toBeVisible()
  for (let n = 1; n <= 6; n++) { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('ControlOrMeta+t'); // blur first: a ⌘T pressed while the last page still holds focus can land in the page
    await expect(page.getByTestId('newtab').getByRole('combobox')).toBeFocused() // gotoUrl only waits 1.5 s for the New tab page: a slow one would navigate the previous page instead; focused means it is the live one
    await gotoUrl(page, `http://127.0.0.1:${port}/p${n}`); await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(n) }
  const box = page.getByTestId('newtab')
  await page.keyboard.press(`${MOD}+t`)
  await box.getByRole('combobox').fill('extra-1')
  await box.getByRole('option').filter({ hasText: 'extra-1.md' }).click()
  const chips = page.locator('.top-rail .bs-tab')
  await expect(chips).toHaveCount(7)
  await page.mouse.move(vp.width / 2, vp.height - 100); await page.waitForTimeout(500)

  // x is relative to the first chip: since #1181 chips keep a 128px minimum and the strip scrolls, so clicking one may scroll it into view; chips must not move against each other
  const rects = () => chips.evaluateAll((els) => { const x0 = els[0]!.getBoundingClientRect().x; return els.map((e) => { const r = e.getBoundingClientRect(); return { id: (e as HTMLElement).dataset.tabId!, x: r.x - x0, w: r.width } }) })
  const base = await rects()
  const same = async (label: string) => {
    for (let i = 0; i < 20; i++) {
      const now = await rects()
      if (now.length === base.length && now.every((c, j) => c.id === base[j]!.id && Math.abs(c.x - base[j]!.x) <= 1 && Math.abs(c.w - base[j]!.w) <= 1)) return
      await page.waitForTimeout(100)
    }
    throw new Error(`${label}: chips moved. before ${JSON.stringify(base)} after ${JSON.stringify(await rects())}`)
  }
  // Equal widths that shrink together.
  expect(Math.max(...base.map((c) => c.w)) - Math.min(...base.map((c) => c.w))).toBeLessThanOrEqual(1)
  await shot('strip')

  // Click every tab in turn (the file has no Back/Forward; the pages do), with a hover elsewhere in the strip and favicons still arriving.
  for (const c of base) {
    const chip = page.locator(`.top-rail .bs-tab[data-tab-id="${c.id}"]`)
    await chip.locator('.bs-body, .bs-field').first().click()
    await page.mouse.move(40, 20) // hover another chip
    await same(`after clicking ${c.id}`)
  }
  for (const c of [...base].reverse()) { await page.locator(`.top-rail .bs-tab[data-tab-id="${c.id}"] .bs-body, .top-rail .bs-tab[data-tab-id="${c.id}"] .bs-field`).first().click(); await same(`reverse ${c.id}`) }
  // A × on every chip, dimmer when inactive; an inactive chip under 64px drops it (as Chrome does), the active one keeps it.
  await expect(chips.locator('.bs-x')).toHaveCount(7)
  const xs = await chips.evaluateAll((els) => els.map((e) => ({ on: e.classList.contains('on'), w: e.getBoundingClientRect().width, shown: getComputedStyle(e.querySelector('.bs-x')!).display !== 'none', op: +getComputedStyle(e.querySelector('.bs-x')!).opacity })))
  for (const x of xs) { expect(x.shown).toBe(x.on || x.w >= 64); if (x.shown && !x.on) expect(x.op).toBeLessThan(1) }
  await page.mouse.move(vp.width / 2, vp.height - 100)
  await shot('after-clicks')
})
