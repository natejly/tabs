import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// Tab strip: drag a tab before another (order persists), Ctrl/Cmd+Shift+Arrow nudges, and dragging a tab out of a split group unsplits.
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Page ${p.slice(1)}</title><body style="margin:0"><h1>${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('drag to reorder tabs, keyboard nudge, drag out of a split group', async ({ page }) => {
  test.setTimeout(180_000)
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot[aria-label="Bot 01"]').click()
  const names = ['one', 'two', 'three']
  for (const n of names) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press(`${MOD}+t`); await expect(page.getByTestId('newtab')).toBeVisible()
    await gotoUrl(page, `http://127.0.0.1:${port}/${n}`)
    await expect(page.locator('.top-rail .bs-tab[data-kind="web"]')).toHaveCount(names.indexOf(n) + 1)
  }
  const chips = page.locator('.top-rail .bs-tab[data-kind="web"]')
  const titles = () => chips.locator('.bs-title').allTextContents()
  await expect.poll(titles).toEqual(['Page one', 'Page two', 'Page three'])

  // Tab 3 dragged onto the first half of tab 1: it lands first, and the order survives a reload.
  const b = (await chips.first().boundingBox())!
  await chips.nth(2).dragTo(chips.first(), { targetPosition: { x: 8, y: b.height / 2 } })
  await expect.poll(titles).toEqual(['Page three', 'Page one', 'Page two'])
  await page.reload(); await page.locator('.rail').waitFor()
  await expect.poll(titles).toEqual(['Page three', 'Page one', 'Page two'])

  // Keyboard: Mod+Shift+Right on the focused first tab moves it one place.
  await chips.first().locator('.bs-body').focus()
  await page.keyboard.press(`${MOD}+Shift+ArrowRight`)
  await expect.poll(titles).toEqual(['Page one', 'Page three', 'Page two'])

  // Split two tabs, then drag one out of the group onto a tab outside it: the split collapses.
  await chips.nth(1).click({ button: 'right' })
  await page.getByRole('menuitem', { name: /Split with/ }).click()
  const group = page.getByTestId('split-group')
  await expect(group.locator('.bs-tab')).toHaveCount(2)
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
  const outside = page.locator('.top-rail .bs-list > .bs-tab[data-kind="web"]') // direct children: chips outside the group
  await group.locator('.bs-tab').first().dragTo(outside.first())
  await expect(group).toHaveCount(0)
  await expect(page.locator('.stage-item.split')).toHaveCount(0)
})
