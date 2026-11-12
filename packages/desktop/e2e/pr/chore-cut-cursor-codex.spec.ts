import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

test('Apps and Plugins no longer list Cursor or Codex; Claude Code stays', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click() // Dev mode shows every plugin card, off ones included
  await openSettingsPage(page, 'Apps')
  const apps = page.getByRole('region', { name: 'Apps', exact: true })
  const plugins = page.getByRole('region', { name: 'Plugins', exact: true })
  await expect(apps.getByRole('button', { name: /^Claude Code/ })).toBeVisible()
  for (const region of [apps, plugins]) {
    await expect(region.getByRole('button', { name: /^Cursor/ })).toHaveCount(0)
    await expect(region.getByRole('button', { name: /^Codex/ })).toHaveCount(0)
  }
  await expect(page.getByText(/cursor-agent|codex login/i)).toHaveCount(0)
})
