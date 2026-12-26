import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'
import { PANE, openStagePanel, panelNames } from '../stage'

test('meetings page renders, and idle bot panel hides activity panels', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'General')
  const dev = page.getByRole('switch', { name: 'Dev mode' })
  if (await dev.getAttribute('aria-checked') !== 'true') await dev.click()
  await openSettingsPage(page, 'Engines & plugins')
  await page.getByRole('region', { name: 'Built-in features', exact: true }).getByRole('button', { name: /Meetings/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible()
  await expect(page.getByLabel('Ask across meetings')).toHaveCount(0)

  await page.locator('.rail-bot').first().click()
  await openStagePanel(page, 'Details')
  expect(await panelNames(page)).toContain('Details')
  for (const n of ['Meetings', 'Subagents', 'Coding', 'Coding sessions']) await expect(page.locator(`.top-rail [data-pin][aria-label="${n}"]`)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator(PANE).getByRole('heading', { name: 'Subagents', exact: true })).toHaveCount(0)
})
