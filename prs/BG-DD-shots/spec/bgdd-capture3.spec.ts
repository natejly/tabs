import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { gotoUrl, openNewTab, openStagePanel } from '../stage'

// BG-DD round 5 capture spec: a real bookmarked page (star on + edit bubble), PR rows at 760x480 scrolled into view, and probes for
// the surfaces the harness cannot open (Files crumbs of an open file, the model fallback link). Not in the product tree.
const dir = process.env.BGDD_SHOTS!
const out = join(dir, 'after')
mkdirSync(out, { recursive: true })

async function snap(page: Page, name: string, target?: Locator, pad = 8) {
  const file = `${out}/${name}-${test.info().project.name}.png`
  const box = target ? await target.boundingBox() : null
  if (target && box) await page.screenshot({ path: file, clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + pad * 2, height: box.height + pad * 2 } })
  else await page.screenshot({ path: file })
  console.log('SHOT', file)
}

let srv: Server
let port = 0
test.beforeAll(async () => {
  srv = createServer((_req, res) => { res.setHeader('content-type', 'text/html'); res.end('<title>Docs page</title><body style="font:20px sans-serif;margin:24px">A page to bookmark</body>') })
  for (let p = 48900; p < 48989; p++) { const ok = await new Promise<boolean>((r) => { srv.once('error', () => r(false)); srv.listen(p, '127.0.0.1', () => r(true)) }); if (ok) { port = p; break } }
})
test.afterAll(() => { srv.close() })

test('browser: star on, edit bubble, bookmarks bar', async ({ page }) => {
  test.setTimeout(120_000)
  await page.locator('.rail').waitFor()
  await openStagePanel(page, 'Details')
  await openNewTab(page)
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  const star = page.locator('.ab-star').first()
  await expect(star).toBeEnabled({ timeout: 20_000 })
  await page.waitForTimeout(800)
  await snap(page, 'ab-star-off-window')
  await star.click()
  const bubble = page.locator('.bm-bubble')
  await expect(bubble).toBeVisible({ timeout: 10_000 })
  await page.waitForTimeout(500)
  await snap(page, 'ab-star-bubble-window')
  await snap(page, 'ab-bubble', bubble)
  await bubble.getByRole('button', { name: 'Done' }).click()
  await page.waitForTimeout(500)
  await expect(star).toHaveAttribute('data-on', '')
  await snap(page, 'ab-star-on-window')
  const bar = page.locator('.bookmarks-bar, .bm-bar, [data-testid="bookmarks-bar"]').first()
  if (await bar.count()) await snap(page, 'bookmarks-bar-after-star', bar)
  const cs = await star.evaluate((el) => { const c = getComputedStyle(el); return { fontSize: c.fontSize, padding: c.padding, color: c.color, border: c.border, bg: c.backgroundColor } })
  writeFileSync(`${out}/ab-star-computed-${test.info().project.name}.json`, JSON.stringify(cs, null, 1))
})

test('probe: Files crumbs and model fallback link', async ({ page }) => {
  await page.locator('.rail').waitFor()
  // The claude-code plugin's CSS is lazy (loaded with its first tab, which 760x480 cannot open): add the repo's own two files verbatim.
  const tabDir = join(process.cwd(), 'src/renderer/src/plugins/claude-code/tab')
  const css = ['view.css', 'tab.css'].map((f) => readFileSync(join(tabDir, f), 'utf8')).join('\n')
  await page.evaluate((c) => { const s = document.createElement('style'); s.id = 'bgdd-probe-css'; s.textContent = c; document.head.appendChild(s) }, css)
  await page.evaluate(() => {
    const host = document.createElement('div')
    host.id = 'bgdd-probe'
    host.style.cssText = 'position:fixed;left:24px;top:120px;z-index:99999;padding:12px;background:var(--bg,#fff);color:var(--text);border:1px solid var(--border);display:flex;flex-direction:column;gap:16px;font-size:var(--t-13)'
    // Exact markup the components render (Files.tsx:210-212, ModelChip.tsx:102): Button = <button class="ui-btn ghost [sm] className"><span class="ui-btn-label">
    const b = (cls: string, text: string, extra = '') => `<button type="button" class="ui-btn ghost ${cls}" ${extra}><span class="ui-btn-label">${text}</span></button>`
    host.innerHTML = `
      <div id="p-crumbs" class="fv-head" style="display:flex;align-items:center;gap:4px"><span class="fv-crumbs">${b('fv-crumb', 'src')}${b('fv-crumb fv-sib', '/', 'aria-label="Entries beside src"')}</span><span class="fv-crumbs">${b('fv-crumb', 'components')}${b('fv-crumb fv-sib', '/', 'aria-label="Entries beside components"')}</span><span class="fv-crumbs"><span>greeting.ts</span></span></div>
      <div id="p-fb"><span class="ct-fallback" role="status">Out of usage until 3:40 PM. Using Haiku 4.5. ${b('ct-fallback-use', 'Use Sonnet 4.5')}</span></div>`
    document.body.appendChild(host)
  })
  const host = page.locator('#bgdd-probe')
  await snap(page, 'probe-crumbs-fallback', host, 12)
  const read = (sel: string) => page.locator(sel).first().evaluate((el) => { const c = getComputedStyle(el); return { fontSize: c.fontSize, padding: c.padding, color: c.color, border: c.border, background: c.backgroundColor, height: c.height } })
  const data = { crumb: await read('#p-crumbs .fv-crumb'), crumbSib: await read('#p-crumbs .fv-sib'), fallbackLink: await read('#p-fb .ct-fallback-use') }
  writeFileSync(`${out}/probe-computed-${test.info().project.name}.json`, JSON.stringify(data, null, 1))
  await page.locator('#p-fb .ct-fallback-use').hover()
  await snap(page, 'probe-fallback-hover', page.locator('#p-fb'), 12)
})
