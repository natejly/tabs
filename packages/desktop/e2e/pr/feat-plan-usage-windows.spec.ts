import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The Claude plan card lists each rate-limit window the status route reports, with its exact percent.
test('Claude plan card shows each reported window with its percent', async ({ page }) => {
  const st = { state: 'signed_in', plan: 'max', enabled: true, prewarm: false, windows: [{ kind: 'five_hour', status: 'allowed', utilization: 0.37 }, { kind: 'seven_day_opus', status: 'allowed_warning', utilization: 0.04 }] }
  await page.evaluate((cur) => {
    const real = window.fetch.bind(window)
    window.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (/\/api\/claude-plan\/status$/.test(url)) return new Response(JSON.stringify(cur), { status: 200, headers: { 'content-type': 'application/json' } })
      return real(input, init)
    }
  }, st)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models')
  const list = page.getByRole('group', { name: 'Claude plan' }).getByRole('list', { name: 'Plan usage windows' })
  await expect(list.getByRole('listitem')).toHaveText(['5-hour: 37% used', 'Weekly Opus: 4% used'])
})
