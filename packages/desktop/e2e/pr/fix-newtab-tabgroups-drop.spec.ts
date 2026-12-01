import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import type { AddressInfo } from 'node:net'

// New tab has no "This page" starters; a file dragged over the chat lights the composer ring and drop clears it.
const SHOTS = '/Users/natejly/Desktop/personal-agent/qa-shots/fix-newtab-tabgroups-drop'
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((_, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Fixture</title><body>x') })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

test('New tab has no page starters', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  await expect(body).toBeVisible()
  await expect(body.getByRole('option', { name: /Summarize this page/ })).toHaveCount(0)
  await expect(body.locator('.ntp-head h3', { hasText: 'This page' })).toHaveCount(0)
})

test('dragging a file over the chat highlights the composer, drop clears it', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const composer = page.locator('.composer').first()
  await expect(composer).toBeVisible()
  const fire = (type: string) => composer.evaluate((el, t) => {
    const dt = new DataTransfer()
    dt.items.add(new File(['x'], 'a.txt', { type: 'text/plain' }))
    el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }))
  }, type)
  await fire('dragover')
  await expect(composer).toHaveClass(/dragging/)
  const ring = await composer.evaluate((el) => getComputedStyle(el).boxShadow)
  expect(ring).not.toBe('none')
  await fire('drop')
  await expect(composer).not.toHaveClass(/dragging/)
})

test('Computer: Start coding session row above New terminal; Library heading is the button', async ({ page }) => {
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  const body = page.getByTestId('newtab')
  await expect(body.getByRole('button', { name: 'Show library' })).toHaveCount(0)
  await expect(body.locator('.ntp-head button', { hasText: /Start coding/ })).toHaveCount(0)
  const lib = body.getByTestId('ntp-more-library')
  await expect(lib).toBeVisible()
  const rows = body.locator('section[aria-label="Computer"] .ntp-row')
  const labels = await rows.allTextContents()
  const c = labels.findIndex((t) => /Start coding session/.test(t)), t = labels.findIndex((x) => /New terminal/.test(x))
  if (c >= 0 && t >= 0) expect(c).toBeLessThan(t)
  await lib.click()
  await expect(page.getByTestId('newtab')).toHaveCount(0)
})

test('New tab and split group screenshots', async ({ page, theme }) => {
  test.setTimeout(120_000)
  mkdirSync(SHOTS, { recursive: true })
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  await page.keyboard.press(`${MOD}+t`)
  await expect(page.getByTestId('newtab')).toBeVisible()
  await page.screenshot({ path: `${SHOTS}/${theme}-newtab.png` })
  await gotoUrl(page, `http://127.0.0.1:${port}/`)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press(`${MOD}+t`)
  await page.getByTestId('newtab').getByTestId('ntp-more-library').click()
  const chips = page.locator('.top-rail .bs-tab')
  await chips.first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Split with current tab' }).click()
  await expect(page.getByTestId('split-group')).toBeVisible()
  await page.locator('.top-rail').screenshot({ path: `${SHOTS}/${theme}-group.png` })
})
