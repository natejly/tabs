import { test, expect } from './fixtures'
import { openSettingsPage } from './settingsNav'

test('Settings: the Context page (and the system prompt on it) is Dev mode only', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'General', exact: true })).toBeVisible()
  await expect(page.locator('.set-nav').getByRole('tab', { name: 'Context', exact: true })).toHaveCount(0)
})

test('Settings > Context shows the system prompt per block (Dev mode)', async ({ page, theme }, testInfo) => {
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'advanced/context')

  await expect(page.getByText('System prompt', { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await expect(page.getByRole('combobox', { name: 'Bot', exact: true })).toBeVisible()
  const first = page.locator('.card').filter({ hasText: 'Product prompt' }).first()
  await expect(first.getByText('Product prompt', { exact: true })).toBeVisible()
  await expect(page.locator('.card').filter({ hasText: "This Bot's persona and instructions" })).toBeVisible()

  await page.getByText('System prompt', { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: testInfo.outputPath(`sysprompt-${theme}.png`) })
  await page.locator('.card').filter({ hasText: "This Bot's persona and instructions" }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: testInfo.outputPath(`sysprompt-${theme}-2.png`) })

  await first.getByRole('radio', { name: 'Raw', exact: true }).click()
  await expect(first.locator('pre')).toContainText('You are a Bot inside "Boathouse", a personal agent app.')
})
