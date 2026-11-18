import http from 'node:http'
import { mkdirSync } from 'node:fs'
import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'

// Option K: one toolbar row (pins, back/forward, the active tab as the address field, chips, +, Hand to the Bot, more, full screen, layout) and a calm New tab. Local fixture pages only.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/toolbar-v2'
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
let srv: http.Server, base = ''
test.beforeAll(async () => {
  srv = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<title>Fixture ${req.url}</title><body style="margin:0;font:20px sans-serif;background:#fff;color:#222"><h1>${req.url}</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
})
test.afterAll(() => { srv.close() })

test('one toolbar row: no Open, no count, the address in the active tab, icon-only Hand to the Bot, a menu, a chevron when tabs overflow; a calm New tab', async ({ page, theme, size: vp }) => {
  test.setTimeout(150_000)
  mkdirSync(SHOTS, { recursive: true })
  const shot = (n: string) => page.screenshot({ path: `${SHOTS}/${vp.width > 1000 ? '1440' : '900'}-${n}-${theme}.png` })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const rail = page.locator('.top-rail')

  // The New tab: the chip says "New tab", the field is in the body (44px, no hint line), rows are 30px
  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  await expect(rail.locator('.bs-tab[data-kind="newtab"]')).toContainText('New tab')
  await expect(rail.locator('.bs-tab.field')).toHaveCount(0)
  const col = (await body.locator('.ntp-col').boundingBox())!
  expect(col.width).toBeLessThanOrEqual(600)
  expect((await body.locator('.ntp-field').boundingBox())!.height).toBe(44)
  await expect(body.locator('.ntp-keys')).toHaveCount(0)
  await expect(body.getByRole('combobox')).toHaveAttribute('placeholder', 'Search or type an address')
  await expect(body.locator('.ntp-head h3', { hasText: /^[A-Z]+$/ })).toHaveCount(0) // sentence case
  const row = body.locator('.ntp-row').first()
  if (await row.count()) expect((await row.boundingBox())!.height).toBe(30)
  await shot('newtab')
  if (vp.width > 1000) { await page.getByTestId('fullscreen').click(); await page.waitForTimeout(400); await shot('newtab-full'); await page.getByTestId('fullscreen').click() }

  // A page: pins, back/forward, the address in the active tab, + , Hand, more, full screen, layout. No "+ Open", no "N ▾".
  const f = body.getByRole('combobox'); await f.fill(`${base}/one`); await f.press('Enter')
  await expect(rail.locator('.bs-tab.field')).toBeVisible()
  await expect(rail.getByRole('button', { name: /^Address: / })).toContainText('127.0.0.1')
  await expect(rail.locator('.stage-open')).toHaveCount(0)
  await expect(rail.locator('.sw-btn')).toHaveCount(0)
  await expect(rail.getByRole('button', { name: 'Back' })).toBeVisible()
  await expect(rail.getByRole('button', { name: 'Forward' })).toBeVisible()
  await expect(rail.getByRole('button', { name: 'Reload' })).toBeVisible()
  await expect(rail.getByRole('button', { name: /^Hand this page to/ })).toBeVisible()
  expect((await rail.getByRole('button', { name: /^Hand this page to/ }).boundingBox())!.width).toBeLessThanOrEqual(32) // icon only: the Bot's face
  await expect(page.locator('.web-bar')).toHaveCount(0) // no second row in the panel
  await expect(rail.locator('.bs-tab.field')).not.toContainText('your logins')
  await rail.getByRole('button', { name: 'More' }).click()
  for (const n of ['Find in page', 'Open in Chrome', 'Copy link', 'Inspect', /Import sign-ins/]) await expect(page.getByRole('menuitem', { name: n })).toBeVisible()
  await page.keyboard.press('Escape')
  await shot('page')
  if (vp.width > 1000) { await page.getByTestId('fullscreen').click(); await page.waitForTimeout(400); await shot('page-full'); await page.getByTestId('fullscreen').click() }

  // Many tabs: the others shrink to chips; past that, a chevron lists them all
  for (let i = 2; i <= 16; i++) {
    await page.keyboard.press(`${MOD}+t`)
    const g = page.getByTestId('newtab').getByRole('combobox'); await g.fill(`${base}/page-${i}`); await g.press('Enter')
    await expect(rail.getByRole('button', { name: /^Address: / })).toContainText('127.0.0.1')
  }
  await expect(rail.getByRole('button', { name: 'All tabs' })).toBeVisible()
  await rail.getByRole('button', { name: 'All tabs' }).click()
  await expect(page.getByRole('menu').first().locator('[role^="menuitem"]')).toHaveCount(16)
  await page.keyboard.press('Escape')
  await shot('overflow')
  // the address is still the Open box
  await rail.getByRole('button', { name: /^Address: / }).click()
  await expect(page.getByRole('dialog', { name: 'Open' })).toBeVisible()
  await page.keyboard.press('Escape')
  void gotoUrl
})
