import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Settings > Privacy & Approvals > Logins: every Bot's grants, grouped by Bot, without any cookie value. The list route is stubbed (a real grant needs Docker and a Mac daemon).
const NOW = Date.now()
const ROWS = [
  { id: 'g1', agentId: 'a1', agentName: 'Ada', site: 'github.com', source: 'chrome', status: 'active', importedAt: NOW, expiresAt: NOW + 6.5 * 86_400_000, cookieCount: 3 },
  { id: 'g2', agentId: 'a1', agentName: 'Ada', site: 'example.org', source: 'box-signin', status: 'missing', importedAt: NOW, expiresAt: NOW + 86_400_000, cookieCount: 1 },
  { id: 'g3', agentId: 'a2', agentName: 'Bo', site: 'notion.so', source: 'chrome', status: 'expired', importedAt: NOW, expiresAt: NOW - 1000, cookieCount: 2 },
]

test('Logins lists every Bot\'s grants with source and status; expired and signed-out rows offer Renew; Revoke asks first', async ({ page }) => {
  // Stubbed in-page: a fulfilled route response is cross-origin from file:// and fails the CORS check.
  await page.evaluate((rows) => {
    const orig = window.fetch.bind(window)
    window.fetch = async (i, init) => {
      const url = String(i instanceof Request ? i.url : i)
      if (url.endsWith('/api/chromeimport/grants/all')) return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(i, init)
    }
  }, ROWS)
  await openSettingsPage(page, 'privacy') // Logins sits on Privacy & Approvals
  const logins = page.locator('section[aria-label="Logins"]')
  await expect(logins.getByText('github.com')).toBeVisible()
  await expect(logins.getByText('From your Mac · Expires in 6 days')).toBeVisible()
  await expect(logins.getByText("Signed in on the Bot's computer · Signed out")).toBeVisible()
  await expect(logins.getByText('From your Mac · Expired')).toBeVisible()
  await expect(logins.getByRole('button', { name: 'Renew' })).toHaveCount(2)
  await expect(logins.getByRole('button', { name: 'Revoke' })).toHaveCount(3)
  await logins.getByRole('button', { name: 'Revoke' }).first().click()
  await expect(page.getByRole('dialog')).toContainText('Remove')
})
