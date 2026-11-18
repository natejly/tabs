import { expect, test } from '../fixtures'
import { gotoUrl, showChat } from '../stage'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// Split tabs on the Stage: the chip menu, dragging a chip onto the Stage, the divider, focus, ⌘W on the focused side, unsplit, persistence, stacking, and a web page filling its pane.
// 127.0.0.1 fixture pages and a Library markdown file only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/app/.claude/worktrees/qa-shots/stage-split-tabs'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>${p === '/two' ? 'Page Two' : 'Page One'}</title><body style="margin:0;background:${p === '/two' ? '#fec' : '#cfe'};border:6px solid #06c;box-sizing:border-box;min-height:100vh;font:20px sans-serif"><h1>${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('split tabs: menu, drag, divider, focus, ⌘W, unsplit, persist, stack, page fills its pane', async ({ page, theme, size: vp }) => {
  test.setTimeout(180_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${name}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot[aria-label="Bot 01"]').click() // the Bot that owns the seeded Library files: a file of another Bot would switch to it, and your pages are per Bot
  await expect(page.locator('.cs-chat')).toBeVisible()

  // Three tabs: two pages and a file.
  await page.keyboard.press(`${MOD}+t`); await gotoUrl(page, `http://127.0.0.1:${port}/one`)
  await expect(page.locator('.stage-item[data-kind="web"]:not(.kept)')).toBeVisible()
  await page.keyboard.press(`${MOD}+t`); await gotoUrl(page, `http://127.0.0.1:${port}/two`)
  await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(2)
  const box = page.getByTestId('newtab')
  await page.keyboard.press(`${MOD}+t`)
  await box.getByRole('combobox').fill('extra-1')
  await box.getByRole('option').filter({ hasText: 'extra-1.md' }).click()
  await expect(page.locator('.stage-item[data-kind="file"]:not(.kept)')).toBeVisible()
  await expect(page.locator('.stage-item.split')).toHaveCount(0)
  const chips = page.locator('.top-rail .bs-tab[data-kind="web"]')
  const panes = page.locator('.stage-item.split')
  const group = page.getByTestId('split-group')

  // 1. Chip menu: right-click a tab that is not in front -> Split with current tab.
  await chips.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split with current tab' }).click()
  await expect(panes).toHaveCount(2)
  await expect(group).toBeVisible()
  await expect(group.locator('.bs-tab')).toHaveCount(2)
  await expect(page.locator('.stage-item.split[data-slot="0"]')).toHaveAttribute('data-kind', 'file') // the current tab stays on the left
  await expect(page.locator('.stage-item.split[data-slot="1"]')).toHaveAttribute('data-kind', 'web')
  await shot('split')

  // 2. The divider: drag, then double-click resets to 50/50. Panes keep their minimum.
  const rect = async (sel: string) => (await page.locator(sel).boundingBox())!
  const half = async () => { const b = await rect('.stage-body'), l = await rect('.stage-item.split[data-slot="0"]'); return l.width / b.width }
  expect(Math.abs((await half()) - 0.5)).toBeLessThan(0.02)
  const div = page.locator('.stage-half')
  const d = (await div.boundingBox())!, body = await rect('.stage-body')
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2); await page.mouse.down()
  await page.mouse.move(body.x + body.width * 0.3, d.y + 40, { steps: 6 }); await page.mouse.up()
  expect(Math.abs((await half()) - 0.3)).toBeLessThan(0.03)
  await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2); await page.mouse.down()
  await page.mouse.move(body.x + 5, d.y + 40, { steps: 6 }); await page.mouse.up()
  expect((await rect('.stage-item.split[data-slot="0"]')).width).toBeGreaterThanOrEqual(238) // min pane
  await div.dblclick()
  expect(Math.abs((await half()) - 0.5)).toBeLessThan(0.02)

  // 3. A web page in the right pane fills its pane (below the pane header, to the pane's edges).
  const fits = async () => {
    for (let i = 0; i < 30; i++) {
      const p = await rect('.stage-item.split[data-slot="1"]'), h = await rect('.stage-item.split[data-slot="1"] .stage-item-head'), v = await rect('.stage-item.split[data-slot="1"] .web-view')
      if (Math.abs(v.x - p.x) <= 2 && Math.abs(v.x + v.width - (p.x + p.width)) <= 2 && v.y >= h.y + h.height - 2 && Math.abs(v.y + v.height - (p.y + p.height)) <= 2) return
      await page.waitForTimeout(100)
    }
    throw new Error(`page not on its pane: ${JSON.stringify([await rect('.stage-item.split[data-slot="1"]'), await rect('.stage-item.split[data-slot="1"] .web-view')])}`)
  }
  await fits()

  // 4. Focus: clicking a pane marks it (header tint), the other is not.
  const head = (n: number) => page.locator(`.stage-item.split[data-slot="${n}"] .stage-item-head`)
  await expect(head(1)).toHaveAttribute('data-focused', 'true')
  await expect(head(0)).not.toHaveAttribute('data-focused', 'true')
  await page.locator('.stage-item.split[data-slot="0"] .md, .stage-item.split[data-slot="0"]').first().click({ position: { x: 40, y: 80 } })
  await expect(head(0)).toHaveAttribute('data-focused', 'true')
  await expect(head(1)).not.toHaveAttribute('data-focused', 'true')
  await shot('focus')

  // 5. Stacked when the Stage is narrow: shrink it with the keyboard. (a narrow window gives the Stage the whole window, so only the wide layout can get this narrow)
  if (await page.locator('.cs-body > .stage-divider').count()) {
    await page.locator('.cs-body > .stage-divider').focus()
    for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowRight')
    await expect(page.locator('.stage-body[data-stacked]')).toBeVisible()
    const a = await rect('.stage-item.split[data-slot="0"]'), b = await rect('.stage-item.split[data-slot="1"]')
    expect(Math.abs(a.x - b.x)).toBeLessThan(2); expect(b.y).toBeGreaterThan(a.y + a.height - 3)
    await shot('stacked')
    await fits()
    await page.locator('.cs-body > .stage-divider').focus()
    for (let i = 0; i < 16; i++) await page.keyboard.press('ArrowLeft')
    await expect(page.locator('.stage-body[data-stacked]')).toHaveCount(0)

  }
  // 6. Persists across a reload: the pair, its order and its share.
  await div.focus(); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
  const before = await half()
  await page.reload(); await page.locator('.rail').waitFor()
  await expect(panes).toHaveCount(2)
  await expect(group).toBeVisible()
  await expect(page.locator('.stage-item.split[data-slot="0"]')).toHaveAttribute('data-kind', 'file')
  expect(Math.abs((await half()) - before)).toBeLessThan(0.03)

  // 7. ⌘W closes the focused side (the file, on the left); the other fills the Stage. (A web page keeps keyboard focus in its guest, so the check is on the file side.)
  await head(0).click()
  await expect(head(0)).toHaveAttribute('data-focused', 'true')
  await page.keyboard.press(`${MOD}+w`)
  await expect(panes).toHaveCount(0)
  await expect(page.locator('.stage-item[data-kind="file"]')).toHaveCount(0)
  await expect(group).toHaveCount(0)
  await expect(chips).toHaveCount(2)

  // 8. Drag a chip onto the right half of the Stage.
  const cur = (await page.locator('.top-rail .bs-tab.on').getAttribute('data-tab-id'))!
  const other = page.locator(`.top-rail .bs-tab[data-kind="web"]:not([data-tab-id="${cur}"])`)
  const otherId = (await other.getAttribute('data-tab-id'))!
  const src = (await other.locator('.bs-body, .bs-field').first().boundingBox())!
  const sb = await rect('.stage-body')
  await page.mouse.move(src.x + 20, src.y + 14); await page.mouse.down()
  for (let i = 1; i <= 12; i++) { await page.mouse.move(src.x + 20 + i * 10, src.y + 14 + i * 12); await page.waitForTimeout(30) } // dragstart needs a few moves to begin
  await page.mouse.move(sb.x + sb.width * 0.5, sb.y + sb.height * 0.5, { steps: 8 })
  await expect(page.getByTestId('split-zone-right')).toBeVisible()
  for (let i = 0; i < 8; i++) { await page.mouse.move(sb.x + sb.width * (0.75 + i * 0.01), sb.y + sb.height * 0.5); await page.waitForTimeout(60) }
  await expect(page.getByTestId('split-zone-right')).toHaveAttribute('data-over', /^(true)?$/)
  await shot('drag-zone')
  await page.mouse.up()
  await expect(panes).toHaveCount(2)
  await expect(page.locator('.stage-item.split[data-slot="1"]')).toHaveAttribute('data-tab', otherId) // dropped on the right
  await expect(page.locator('.stage-item.split[data-slot="0"]')).toHaveAttribute('data-tab', cur)

  // 9. Unsplit from the pane header, then ⌘⇧\ splits with the previous tab, the chip menu swaps and unsplits.
  await head(0).getByRole('button', { name: 'Unsplit' }).click()
  await expect(panes).toHaveCount(0)
  await expect(chips).toHaveCount(2)
  await page.keyboard.press(`${MOD}+Shift+Backslash`)
  await expect(panes).toHaveCount(2)
  const first = (await page.locator('.stage-item.split[data-slot="0"]').getAttribute('data-tab'))!
  await group.locator('.bs-tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Swap sides' }).click()
  await expect(page.locator('.stage-item.split[data-slot="1"]')).toHaveAttribute('data-tab', first)
  await group.locator('.bs-tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Unsplit' }).click()
  await expect(panes).toHaveCount(0)
  await showChat(page)
})
