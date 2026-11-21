import { expect, test } from '../fixtures'
import { openStagePanel } from '../stage'

test('the app page may go full screen (permission handler used to deny it)', async ({ page }) => {
  await page.evaluate(() => {
    const b = document.createElement('button')
    b.id = 'qa-fs'
    b.textContent = 'fs'
    b.style.cssText = 'position:fixed;top:0;left:0;z-index:99999'
    b.onclick = () => void document.body.requestFullscreen()
    document.body.appendChild(b)
  })
  await page.click('#qa-fs')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null), { timeout: 5000 }).toBe(true)
  // Exit is best effort: on macOS Electron sometimes ignores exitFullscreen during/after the animation (flaky ~30%), which says nothing about the permission.
  await expect.poll(() => page.evaluate(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    return document.fullscreenElement === null
  }), { timeout: 4000 }).toBe(true).catch(() => {})
  await page.evaluate(() => document.getElementById('qa-fs')?.remove())
})

test("the Computer tab's Bot's computer card keeps polling /box", async ({ page, env }) => {
  // The e2e fixture stubs GET /box inside the page (fetch is patched, so no request leaves it): count the calls at that layer, wrapping the fixture's stub.
  await page.evaluate(() => {
    const w = window as unknown as { __boxHits: number }
    w.__boxHits = 0
    const orig = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
      if ((init?.method ?? 'GET').toUpperCase() === 'GET' && /^\/api\/agents\/[^/]+\/box$/.test(new URL(url, location.href).pathname)) w.__boxHits++
      return orig(input, init)
    }
  })
  const hits = () => page.evaluate(() => (window as unknown as { __boxHits: number }).__boxHits)
  await page.locator(`.rail-bot[data-id="${env.throwaway}"]`).click()
  await expect(page.getByRole('region', { name: 'Chat with Throwaway' })).toBeVisible() // the click swaps the open Main chat (#828)
  await openStagePanel(page, 'Details')
  await openStagePanel(page, 'Computer')
  await expect(page.getByRole('heading', { name: "Bot's computer" })).toBeVisible()
  await expect.poll(hits, { timeout: 12_000 }).toBeGreaterThanOrEqual(2)
})
