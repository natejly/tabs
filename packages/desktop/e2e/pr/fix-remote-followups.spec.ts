import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// One shared spec for the remote follow-ups PR; each item has its own self-contained describe block.
test.describe('remove machine', () => {
  // /api/devices and the machine DELETE are stubbed in the page (a real machine only goes offline after 30 s); the server route has its own tests.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const orig = window.fetch.bind(window)
      const w = window as any
      w.__removed = []
      const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })
      const row = (id: string, label: string, kind: string, online: boolean) => ({ id, label, platform: 'linux', kind, online, lastSeen: Date.now() - (online ? 0 : 3_600_000), canRunAgents: true, revocable: kind !== 'home', secrets: false })
      window.fetch = async (input: any, init?: any) => {
        const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
        const method = init?.method ?? 'GET'
        if (u.pathname === '/api/devices' && method === 'GET') {
          return json({ devices: [row('home1', 'Home Mac', 'home', true), row('m-off', 'old-box', 'computer', false), row('m-on', 'live-box', 'computer', true)].filter((d) => !w.__removed.includes(d.id)) })
        }
        const m = /^\/api\/devices\/([^/]+)\/machine$/.exec(u.pathname)
        if (m && method === 'DELETE') { w.__removed.push(m[1]); return json({ ok: true }) }
        return orig(input, init)
      }
    })
    await page.reload()
    await page.locator('.rail').waitFor()
  })

  test('Remove is enabled for an offline machine, disabled online, and removal needs the confirm', async ({ page }) => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Connections')
    const off = page.locator('li', { hasText: 'old-box' })
    const on = page.locator('li', { hasText: 'live-box' })
    await expect(off).toBeVisible()
    await expect(off.getByRole('button', { name: 'Remove old-box' })).toBeEnabled()
    await expect(on.getByRole('button', { name: 'Remove live-box' })).toBeDisabled()
    await expect(page.locator('li', { hasText: 'Home Mac' }).getByRole('button', { name: /^Remove/ })).toHaveCount(0)

    await off.getByRole('button', { name: 'Remove old-box' }).click()
    const dlg = page.getByRole('alertdialog')
    await expect(dlg).toContainText('Remove old-box?')
    await dlg.getByRole('button', { name: 'Cancel' }).click()
    await expect(dlg).toHaveCount(0)
    await expect(off).toBeVisible()
    expect(await page.evaluate(() => (window as any).__removed)).toEqual([])

    await off.getByRole('button', { name: 'Remove old-box' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click()
    await expect(page.locator('li', { hasText: 'old-box' })).toHaveCount(0)
    await expect(on).toBeVisible()
    expect(await page.evaluate(() => (window as any).__removed)).toEqual(['m-off'])
  })
})
