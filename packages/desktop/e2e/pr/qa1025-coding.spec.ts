import { expect, test } from '../fixtures'

// Codex is detection only: when the CLI is installed but signed out the Apps page says so plainly, and nothing throws.
test('Codex app shows a clear not-signed-in state', async ({ page }) => {
  await page.evaluate(() => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/api/codex/status')) return new Response(JSON.stringify({ installed: true, loggedIn: false }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Apps', exact: true }).click()
  await page.getByRole('region', { name: 'Apps', exact: true }).getByRole('button', { name: /Codex/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Not signed in' })).toContainText('codex login')
})

test('Codex app shows not installed', async ({ page }) => {
  await page.evaluate(() => {
    const orig = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/api/codex/status')) return new Response(JSON.stringify({ installed: false, loggedIn: false }), { status: 200, headers: { 'content-type': 'application/json' } })
      return orig(input, init)
    }
  })
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Apps', exact: true }).click()
  await page.getByRole('region', { name: 'Apps', exact: true }).getByRole('button', { name: /Codex/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Not installed' })).toBeVisible()
})
