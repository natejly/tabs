import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

const openSettings = async (page: import('@playwright/test').Page) => {
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
}

// f61ea6a0: Health is for everyone now; the stats page is Raw health.
test('Dev mode shows a Raw health page with stats and recent errors; plain mode has no Raw health page', async ({ page, env }) => {
  const msg = `observe-probe-${Date.now()}`
  const r = await fetch(env.url + '/api/errors', { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ source: 'renderer', msg }) })
  expect(r.status).toBe(200)

  await page.evaluate(() => window.desktop.setDevMode(false))
  await openSettings(page)
  await expect(page.locator('.set-nav [role=tab]').filter({ hasText: 'Logs' })).toHaveCount(0)

  try {
    await page.evaluate(() => window.desktop.setDevMode(true))
    await openSettings(page)
    await openSettingsPage(page, 'Raw health') // the Logs page
    await expect(page.getByText('Failed background wakes')).toBeVisible()
    await expect(page.getByText('Crashes', { exact: true })).toBeVisible()
    await expect(page.getByText('Reconnects since start')).toBeVisible()
    await expect(page.getByRole('region', { name: 'Recent errors' }).locator('.stack').filter({ hasText: msg })).toContainText('Shown to you', { timeout: 15_000 }) // a renderer crash is shown on the renderer surface
    await expect(page.getByRole('region', { name: 'Health, last 24 hours' }).getByRole('button', { name: 'Refresh' })).toBeVisible() // Processes has a Refresh too
  } finally { await page.evaluate(() => window.desktop.setDevMode(false)) }
})
