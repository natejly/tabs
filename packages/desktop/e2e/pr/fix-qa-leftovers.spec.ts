import { expect, test } from '../fixtures'

// QA leftovers: a deleted Bot left selected must not be requested (console 404s), and the active blank chip keeps its × reachable at any tab count.
test('a persisted selected Bot that no longer exists falls back to a live Bot and the stale id is cleared', async ({ page, env }) => {
  await page.evaluate(() => localStorage.setItem('boathouse.selected', 'bot-that-was-deleted'))
  await page.reload(); await page.locator('.rail').waitFor() // the fixture fails the test on any console 404 for the dead id
  await expect.poll(() => page.evaluate(() => localStorage.getItem('boathouse.selected'))).not.toBe('bot-that-was-deleted')
  const id = await page.evaluate(() => localStorage.getItem('boathouse.selected'))
  const bots = await (await fetch(`${env.url}/api/agents`, { headers: { authorization: `Bearer ${env.token}` } })).json() as { id: string }[]
  expect(bots.map((b) => b.id)).toContain(id)
})

test('the active address chip on a blank page keeps its × inside the chip and clickable with five tabs', async ({ page }) => {
  await page.locator('.rail .rail-bot').first().click()
  const rail = page.locator('.top-rail')
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
  const dismiss = async () => { await page.waitForTimeout(500); while (await page.locator('.palette-backdrop').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(300) } } // a blank page opens its address box a beat after it loads
  for (let i = 0; i < 5; i++) { await dismiss(); if (await rail.locator('.stage-open').count()) await rail.locator('.stage-open').click(); else await page.keyboard.press(`${mod}+t`); const f = page.getByTestId('newtab').getByRole('combobox'); await f.fill('about:blank'); await f.press('Enter'); await expect(rail.locator('.bs-tab.field')).toBeVisible(); await expect(page.getByTestId('newtab')).toHaveCount(0) } // blank pages: the active chip is the address field
  await dismiss()
  await page.mouse.move(400, 500)
  const chips = rail.locator('.bs-tab')
  expect(await chips.count()).toBeGreaterThanOrEqual(5)
  const on = rail.locator('.bs-tab.on')
  await expect(on).toHaveCount(1)
  const cb = (await on.boundingBox())!, x = (await on.locator('.bs-x').boundingBox())!
  expect(x.x + x.width, 'the × ends inside the chip').toBeLessThanOrEqual(cb.x + cb.width + 0.5)
  expect(x.x, 'the × starts inside the chip').toBeGreaterThanOrEqual(cb.x)
  const body = on.locator('.bs-body, .bs-field')
  const bb = (await body.first().boundingBox())!
  expect(bb.x + bb.width, 'the label ends before the ×').toBeLessThanOrEqual(x.x + 0.5)
  const before = await chips.count()
  await on.hover(); await on.locator('.bs-x').click({ timeout: 3000 })
  await expect(chips).toHaveCount(before - 1)
})
