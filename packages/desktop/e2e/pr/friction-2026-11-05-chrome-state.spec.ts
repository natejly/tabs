import type { Page } from '@playwright/test'
import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

// Apps > Your Chrome: "Needs permission" (connected but no grant) and "Not connected, last seen ...". Electron file:// fetches aren't intercepted by page.route, so the stub patches fetch in the page.
const base = { connected: false, active: false, stopped: false, extensionPaired: true, sites: [], granted: null, lastClose: null, lastSeenAt: null }
async function stub(page: Page, st: typeof base | Record<string, unknown>) {
  await page.evaluate((cur) => {
    const w = window as unknown as { __real?: typeof fetch }
    w.__real ??= window.fetch.bind(window)
    const real = w.__real
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (/\/api\/chromectl\/status$/.test(url)) return new Response(JSON.stringify(cur), { status: 200, headers: { 'content-type': 'application/json' } })
      return real(input, init)
    }
  }, st)
}

test('Your Chrome shows Needs permission and Not connected, last seen', async ({ page }) => {
  await stub(page, { ...base, connected: true, granted: false })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page) // the built-in feature cards are Dev mode, on Engines & Macs
  await openSettingsPage(page, 'Engines & Macs')
  await page.getByRole('button', { name: /Your Chrome/ }).first().click()
  const conn = page.getByRole('region', { name: 'Chrome connection', exact: true })
  await expect(conn.getByText('Needs permission')).toBeVisible()
  await expect(conn.getByText(/Let Boathouse use Chrome/)).toBeVisible()
  await expect(conn.getByText(/Load unpacked/)).toHaveCount(0) // the install steps are wrong for this state
  await stub(page, { ...base, lastSeenAt: Date.now() - 5 * 60_000 })
  await expect(conn.getByText('Not connected, last seen 5m ago')).toBeVisible({ timeout: 8000 }) // the view polls every 3 s
})
