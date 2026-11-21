import { expect, test } from '../fixtures'
import { enableDevMode, openSettingsPage } from '../settingsNav'

test('Apps and Built-in features no longer list Cursor or Codex; Claude Code stays', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await enableDevMode(page) // Dev mode shows every plugin card, off ones included
  await openSettingsPage(page, 'Connections')
  const apps = page.getByRole('region', { name: 'Apps', exact: true })
  await expect(apps.getByRole('button', { name: /^Claude Code/ })).toBeVisible()
  await expect(apps.getByRole('button', { name: /^Cursor/ })).toHaveCount(0)
  await expect(apps.getByRole('button', { name: /^Codex/ })).toHaveCount(0)
  await openSettingsPage(page, 'Engines & Macs') // the Plugins group is Built-in features here
  const plugins = page.getByRole('region', { name: 'Built-in features', exact: true })
  await expect(plugins.getByRole('button', { name: /^Cursor/ })).toHaveCount(0)
  await expect(plugins.getByRole('button', { name: /^Codex/ })).toHaveCount(0)
  await expect(page.getByText(/cursor-agent|codex login/i)).toHaveCount(0)
})
