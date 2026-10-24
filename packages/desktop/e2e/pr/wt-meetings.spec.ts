import { expect, test } from '../fixtures'

test('meetings page renders, and idle bot panel hides activity tabs', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'General' }).click()
  const tweaker = page.getByRole('switch', { name: 'Tweaker mode' })
  if (await tweaker.getAttribute('aria-checked') !== 'true') await tweaker.click()
  await page.getByRole('tab', { name: 'Apps', exact: true }).click()
  await page.getByRole('region', { name: 'Plugins', exact: true }).getByRole('button', { name: /Meetings/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Start meeting' })).toBeVisible()
  await expect(page.getByLabel('Ask across meetings')).toHaveCount(0)

  await page.locator('.rail-bot').first().click()
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const tabs = page.getByRole('tablist', { name: 'Bot panel' })
  await expect(tabs).toBeVisible()
  await expect(tabs.getByRole('tab', { name: 'Details' })).toBeVisible()
  await expect(tabs.getByRole('tab', { name: 'Library' })).toBeVisible()
  await expect(tabs.getByRole('tab', { name: 'Meetings' })).toHaveCount(0)
  await expect(tabs.getByRole('tab', { name: 'Subagents' })).toHaveCount(0)
  await expect(tabs.getByRole('tab', { name: 'Coding' })).toHaveCount(0)
  await expect(page.locator('.pane-body').getByRole('heading', { name: 'Subagents', exact: true })).toHaveCount(0)
})
