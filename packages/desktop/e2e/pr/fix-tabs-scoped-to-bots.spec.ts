import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// Each Bot has its own tabs, active tab and split. Switching Bots swaps the strip; switching back restores it without reloading a page (no new request, same webContents). Move to another Bot from the chip menu.
// 127.0.0.1 fixture pages only.
const SHOTS = '/private/tmp/claude-501/-Users-natejly-Desktop-personal-agent-app/67520788-5d3d-433c-9154-4751f76db0ac/scratchpad/tabs-scoped'
let srv: Server, port = 0
const hits: Record<string, number> = {}
test.beforeAll(async () => {
  srv = createServer((req, res) => {
    const p = (req.url ?? '/').split('?')[0]!
    if (p === '/favicon.ico') { res.statusCode = 404; res.end(); return }
    hits[p] = (hits[p] ?? 0) + 1
    res.setHeader('content-type', 'text/html')
    res.end(`<!doctype html><title>Fixture ${p.slice(1)}</title><body style="margin:0;background:#cfe;font:20px sans-serif"><h1>${p}</h1>`)
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('tabs belong to the Bot they were opened in: switch, restore, split, move', async ({ page, theme, size: vp }) => {
  test.setTimeout(240_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (name: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? 'large' : 'small'}-${theme}-${name}.png`, clip: { x: 0, y: 0, width: vp.width, height: 120 } })
  await page.reload(); await page.locator('.rail').waitFor()
  const bots = page.locator('.rail .rail-bot')
  const A = (await bots.nth(0).getAttribute('data-id'))!, B = (await bots.nth(1).getAttribute('data-id'))!
  const bName = ((await bots.nth(1).getAttribute('aria-label')) ?? '').replace(/\s*[·,(].*$/, '')
  const chips = page.locator('.top-rail .bs-tab[data-kind="web"]')
  const bot = (id: string) => page.locator(`.rail .rail-bot[data-id="${id}"]`).click()
  const open = async (path: string) => { await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('ControlOrMeta+t'); await gotoUrl(page, `http://127.0.0.1:${port}${path}`); await expect(page.locator('.stage-item:not(.kept)[data-kind="web"]')).toBeVisible() }
  const ids = () => chips.evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.tabId!))
  const wcOf = (tabId: string) => page.evaluate((id) => (document.querySelector(`.stage-item[data-tab="${id}"] webview`) as unknown as { getWebContentsId(): number } | null)?.getWebContentsId() ?? null, tabId)

  // Two tabs in A.
  await bot(A); await expect(page.locator('.cs-chat')).toBeVisible()
  await open('/a1'); await expect(chips).toHaveCount(1)
  await open('/a2'); await expect(chips).toHaveCount(2)
  const aIds = await ids()
  const aActive = (await page.locator('.top-rail .bs-tab.on').getAttribute('data-tab-id'))!
  expect(aActive).toBe(aIds[1])
  const wcA = [await wcOf(aIds[0]!), await wcOf(aIds[1]!)]
  expect(wcA.every((x) => x !== null)).toBe(true)
  await shot('bot-a')

  // B: its strip is empty; one tab of its own.
  await bot(B)
  await expect(chips).toHaveCount(0)
  await expect(page.locator('.stage-item:not(.kept)[data-kind="web"]')).toHaveCount(0)
  await open('/b1'); await expect(chips).toHaveCount(1)
  const bIds = await ids()
  expect(aIds).not.toContain(bIds[0])
  await shot('bot-b')

  // Back to A: the same two tabs, the same active one, the pages never reloaded.
  await bot(A)
  await expect(chips).toHaveCount(2)
  expect(await ids()).toEqual(aIds)
  await expect(page.locator('.top-rail .bs-tab.on')).toHaveAttribute('data-tab-id', aActive)
  expect([await wcOf(aIds[0]!), await wcOf(aIds[1]!)]).toEqual(wcA)
  expect([hits['/a1'], hits['/a2'], hits['/b1']]).toEqual([1, 1, 1])
  await expect(page.locator('.stage-item:not(.kept)[data-kind="web"] .web-view')).toBeVisible()

  // A's split comes back with A.
  await chips.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split with current tab' }).click()
  await expect(page.locator('.stage-item.split')).toHaveCount(2)
  await bot(B); await expect(page.locator('.stage-item.split')).toHaveCount(0)
  await bot(A); await expect(page.locator('.stage-item.split')).toHaveCount(2)
  await expect(page.getByTestId('split-group')).toBeVisible()
  await page.locator('.top-rail [role="group"] .bs-tab').first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Unsplit' }).click()
  await expect(page.locator('.stage-item.split')).toHaveCount(0)

  // Move a tab A -> B from the chip menu: A keeps one, B has two, the page is the same one.
  const moved = aIds[0]!
  await page.locator(`.top-rail .bs-tab[data-tab-id="${moved}"]`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to…' }).click()
  await page.getByRole('menu', { name: 'Move to' }).getByRole('menuitem').filter({ has: page.locator('.truncate', { hasText: new RegExp(`^${bName}$`) }) }).click()
  await expect(chips).toHaveCount(1)
  await shot('after-move-a')
  await bot(B)
  await expect(chips).toHaveCount(2)
  expect(await ids()).toContain(moved)
  expect(await wcOf(moved)).toBe(wcA[0])
  expect(hits['/a1']).toBe(1) // not reloaded by the move
  await shot('after-move-b')
})
