import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// The sidebar is icons only: the old "Show Bot names" switch is gone, and a value stored by an older build changes nothing.
test('a stored showBotNames puts no names under the rail icons', async ({ page, env }) => {
  const set = (on: boolean) => fetch(`${env.url}/api/settings`, { method: 'PUT', headers: { authorization: `Bearer ${env.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ showBotNames: on, liquidGlass: !on }) })
  try {
    await set(true)
    await openSettingsPage(page, 'Appearance')
    await expect(page.getByRole('switch', { name: 'Show Bot names' })).toHaveCount(0)
    await expect(page.locator('.rail .rail-tile.rail-bot').first()).toBeVisible()
    await expect(page.locator('.rail .rail-tile.rail-bot .rail-label')).toHaveCount(0)
  } finally { await set(false) }
})
