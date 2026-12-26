import { expect, test } from '../fixtures'
import { openCodingAgents, openSettingsPage } from '../settingsNav'
import { shotPath } from '../shot'

// Settings lists linked computers: an offline one says why and when it was last there, and can be asked again; one reached at another address says which.
// The API is stubbed; which address gets the link, and the waiting between asks, are server tests (server/src/plugins/claude-code/peers.route.test.ts).
test('an offline linked computer says why, and Try again brings it back', async ({ page }) => {
  test.setTimeout(90_000)
  await page.addInitScript(() => {
    const orig = window.fetch.bind(window)
    const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } })
    const now = Date.now()
    const up = { id: 'peer1', name: 'Linux box', url: 'http://100.64.0.2:4000', route: 'https://linux-box.example.ts.net', online: true, pairedAt: now - 86_400_000, sessions: 2 }
    let down: Record<string, unknown> = { id: 'peer2', name: 'Studio Mac', url: 'http://100.64.0.3:4000', online: false, pairedAt: now - 86_400_000, lastOkAt: now - 3 * 3_600_000, error: 'Studio Mac is not reachable', sessions: 1 }
    window.fetch = async (input: any, init?: any) => {
      const p = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href).pathname
      if (p === '/api/claude-code/peers') return json([up, down])
      if (p === '/api/claude-code/peers/peer2/retry' && init?.method === 'POST') {
        down = { ...down, online: true, error: undefined }
        return json(down)
      }
      return orig(input, init)
    }
  })
  await page.reload()
  await page.locator('.rail').waitFor()
  await openSettingsPage(page, 'Models')
  await openCodingAgents(page)
  const rows = page.getByTestId('peer-row')
  const linux = rows.filter({ hasText: 'Linux box' }), mac = rows.filter({ hasText: 'Studio Mac' })
  await expect(linux).toContainText('online')
  await expect(linux).toContainText('now at linux-box.example.ts.net')
  await expect(linux.getByTestId('peer-retry')).toHaveCount(0)
  await expect(mac).toContainText('Studio Mac is not reachable')
  await expect(mac).toContainText('last seen')
  await mac.scrollIntoViewIfNeeded()
  await page.screenshot({ path: shotPath('linked-computers.png') })
  await mac.getByTestId('peer-retry').click()
  await expect(mac).toContainText('online')
  await expect(mac).not.toContainText('not reachable')
  await expect(mac.getByTestId('peer-retry')).toHaveCount(0)
})
