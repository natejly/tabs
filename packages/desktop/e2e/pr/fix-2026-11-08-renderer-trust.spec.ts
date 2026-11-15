import { test, expect } from '../fixtures'

test('side pane at narrow width leaves the composer usable; tabs stay on one row', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  await expect(pane).toBeVisible()
  const send = page.locator('.composer-wrap .send') // send, or the live-voice button when the box is empty
  await expect(send).toBeInViewport()
  const hit = await send.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    return { isSend: el.contains(top), inPane: !!top?.closest('.right-pane') }
  })
  expect(hit).toEqual({ isSend: true, inPane: false })
  const tabs = pane.getByRole('tablist')
  const heights = await tabs.getByRole('tab').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size)
  expect(heights).toBe(1)
})

test('sidebar search tooltip says Search, not More', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await page.locator('[data-shortcut="new"]').hover() // the search tile is the ⌘N box's entry now (#812 dropped the switcher)
  await expect(page.locator('.tip')).toContainText(/^Search · /)
})

test('context menu opened then page navigated away does not crash', async ({ page }) => {
  await page.locator('.rail').waitFor()
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('.rail').click({ button: 'right', position: { x: 20, y: 200 } })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.waitForTimeout(300)
  expect(errors).toEqual([])
})
