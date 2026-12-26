import { expect, test } from '../fixtures'
import { gotoUrl } from '../stage'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

// Dragging the divider moves the whole tab strip. The tabs must ride along with it, not replay their slide at every step.
let srv: Server, port = 0
test.beforeAll(async () => {
  srv = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>Page ${(req.url ?? '/').slice(1)}</title><h1>Page</h1>`) })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  port = (srv.address() as AddressInfo).port
})
test.afterAll(() => { srv.close() })

test('tabs stay put in the strip while the divider is dragged', async ({ page }) => {
  test.skip(await page.evaluate(() => innerWidth < 960), 'a narrow window has no Split')
  await page.reload(); await page.locator('.rail').waitFor()
  await page.locator('.rail .rail-bot').first().click()
  const tabs = page.locator('.top-rail .bs-tab[data-kind="web"]')
  for (let n = 1; n <= 3; n++) {
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await page.keyboard.press('ControlOrMeta+t')
    await expect(page.getByTestId('newtab').getByRole('combobox')).toBeFocused()
    await gotoUrl(page, `http://127.0.0.1:${port}/p${n}`); await expect(tabs).toHaveCount(n)
  }
  await expect(page.locator('.stage-divider')).toBeVisible()
  await page.waitForTimeout(400) // the opening slides are over
  await page.evaluate(() => {
    const w = window as unknown as { slides: number; anim: typeof Element.prototype.animate }
    w.slides = 0; w.anim = Element.prototype.animate
    Element.prototype.animate = function (...a) { if (this.classList.contains('bs-tab')) w.slides++; return w.anim.apply(this, a) }
  })
  const b = (await page.locator('.stage-divider').boundingBox())!
  const x = b.x + b.width / 2, y = b.y + b.height / 2, before = (await tabs.first().boundingBox())!.x
  await page.mouse.move(x, y); await page.mouse.down()
  for (let i = 1; i <= 12; i++) { await page.mouse.move(x - i * 8, y); await page.waitForTimeout(16) }
  await page.mouse.up()
  expect(Math.abs((await tabs.first().boundingBox())!.x - before)).toBeGreaterThan(40) // the strip did move
  expect(await page.evaluate(() => (window as unknown as { slides: number }).slides)).toBe(0)

  // a tab that really changes place still slides
  await page.evaluate(() => document.documentElement.setAttribute('data-input', 'pointer'))
  await tabs.nth(-2).hover(); await tabs.nth(-2).locator('.bs-x, [aria-label^="Close"]').first().click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { slides: number }).slides)).toBeGreaterThan(0)
  await page.evaluate(() => { Element.prototype.animate = (window as unknown as { anim: typeof Element.prototype.animate }).anim })
})
