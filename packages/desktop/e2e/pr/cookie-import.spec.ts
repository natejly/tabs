import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings > General > Browser > Shared with Bots: only the logins handed to a Bot from a web tab are listed (the old Logins section with every grant, Renew and statuses is gone). The list route is stubbed (a real grant needs Docker and a Mac daemon).
const NOW = Date.now()
const ROWS = [
  { id: 'g1', agentId: 'a1', agentName: 'Ada', site: 'github.com', source: 'web-tab', status: 'active', importedAt: NOW, expiresAt: NOW + 6.5 * 86_400_000, cookieCount: 3 },
  { id: 'g2', agentId: 'a1', agentName: 'Ada', site: 'example.org', source: 'box-signin', status: 'missing', importedAt: NOW, expiresAt: NOW + 86_400_000, cookieCount: 1 },
  { id: 'g3', agentId: 'a2', agentName: 'Bo', site: 'notion.so', source: 'chrome', status: 'expired', importedAt: NOW, expiresAt: NOW - 1000, cookieCount: 2 },
]

test('Shared with Bots lists only active web-tab logins, with Revoke; the other grants are not listed', async ({ page }) => {
  // Stubbed in-page: a fulfilled route response is cross-origin from file:// and fails the CORS check.
  await page.evaluate((rows) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (i, init) => {
      const url = String(i instanceof Request ? i.url : i)
      if (url.endsWith('/api/chromeimport/grants/all')) return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(i, init)
    }
  }, ROWS)
  await openSettingsPage(page, 'General') // Browser section
  const shared = page.locator('[data-setting="general.browser-shared"]')
  await expect(shared.getByText('Your login for github.com')).toBeVisible()
  await expect(shared.getByText('example.org')).toHaveCount(0)
  await expect(shared.getByText('notion.so')).toHaveCount(0)
  await expect(shared.getByRole('button', { name: 'Renew' })).toHaveCount(0)
  await expect(shared.getByRole('button', { name: 'Revoke' })).toHaveCount(1)
  await expect(shared.getByRole('button', { name: "Revoke Ada's login for github.com" })).toBeVisible()
})
