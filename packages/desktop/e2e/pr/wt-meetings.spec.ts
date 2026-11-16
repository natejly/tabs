import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { PANE, openStagePanel } from '../stage'

test('meetings page renders, and idle bot panel hides activity panels', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await openSettingsPage(page, 'Apps')
  await page.getByRole('region', { name: 'Plugins', exact: true }).getByRole('button', { name: /Meetings/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible()
  await expect(page.getByLabel('Ask across meetings')).toHaveCount(0)

  await page.locator('.rail-bot').first().click()
  await openStagePanel(page, 'Details')
  await page.locator('.sw-btn').first().click()
  const panels = page.getByRole('group', { name: 'Panels' })
  await expect(panels.getByRole('menuitem', { name: 'Details' })).toBeVisible()
  for (const n of ['Meetings', 'Subagents', 'Coding', 'Coding sessions']) await expect(panels.getByRole('menuitem', { name: n })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator(PANE).getByRole('heading', { name: 'Subagents', exact: true })).toHaveCount(0)
})
