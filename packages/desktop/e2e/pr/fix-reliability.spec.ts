import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('a renderer error posted to /api/errors shows under Recent errors with its source; a bogus source is rejected', async ({ page, env }) => {
  const post = (body: unknown) => fetch(env.url + '/api/errors', { method: 'POST', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const msg = `reliability-probe-${Date.now()}`
  expect((await post({ source: 'renderer', msg })).status).toBe(200)
  expect((await post({ source: 'bogus', msg })).status).toBe(400)

  try {
    await page.evaluate(() => window.desktop.setDevMode(true))
    await page.reload()
    await page.locator('.rail').waitFor()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await openSettingsPage(page, 'Logs') // Loop log and Raw health share the Logs page
    await expect(page.getByText('Recent errors', { exact: true })).toBeVisible()
    await expect(page.locator('pre.pane-instructions').filter({ hasText: msg })).toContainText(new RegExp(`renderer client ${msg}`), { timeout: 15_000 }) // the page also re-polls every 5s
  } finally { await page.evaluate(() => window.desktop.setDevMode(false)) }
})
