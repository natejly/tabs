import { expect, test } from '../fixtures'

const openSettings = async (page: import('@playwright/test').Page) => {
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
}

test('Dev mode shows a Health page with stats and recent errors; plain mode has no Health page', async ({ page, env }) => {
  const msg = `observe-probe-${Date.now()}`
  const r = await fetch(env.url + '/api/errors', { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ source: 'renderer', msg }) })
  expect(r.status).toBe(200)

  await page.evaluate(() => window.desktop.setDevMode(false))
  await openSettings(page)
  await expect(page.locator('.set-nav [role=tab]').filter({ hasText: 'Health' })).toHaveCount(0)

  try {
    await page.evaluate(() => window.desktop.setDevMode(true))
    await openSettings(page)
    await page.locator('.set-nav [role=tab]').filter({ hasText: 'Health' }).click()
    await expect(page.getByText('Failed background wakes')).toBeVisible()
    await expect(page.getByText('Crashes (24 h)')).toBeVisible()
    await expect(page.getByText('Reconnects since start')).toBeVisible()
    await expect(page.locator('.list-item').filter({ hasText: msg })).toContainText('loud', { timeout: 15_000 }) // a renderer crash is loud on the renderer surface
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible()
  } finally { await page.evaluate(() => window.desktop.setDevMode(false)) }
})
