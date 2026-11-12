import { test, expect } from './fixtures'
import { openSettingsPage } from './settingsNav'

const OUT = '/private/tmp/claude-501/-Users-natejly--claude-spares-spare-NQBT04/ebd3d834-243e-47f6-a652-761d8271d873/scratchpad'

test('Settings > Context shows the system prompt per block (Dev mode)', async ({ page, theme }) => {
  await page.evaluate(() => (window as any).desktop.setDevMode(true))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'advanced/context')
  const card = page.locator('.card', { hasText: 'Product prompt' })
  await expect(card).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Exactly what this Bot is told before every conversation. Read-only.')).toBeVisible()
  await expect(page.locator('.card', { hasText: "This Bot's persona and instructions" })).toBeVisible()
  await page.getByText('System prompt', { exact: true }).first().evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: `${OUT}/sysprompt-${theme}.png` })
  await page.locator('.card', { hasText: "This Bot's persona and instructions" }).evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: `${OUT}/sysprompt-${theme}-2.png` })
  await card.getByRole('radio', { name: 'Raw' }).click().catch(() => card.getByText('Raw', { exact: true }).click())
  await expect(card.locator('pre')).toContainText('You are a Bot inside "Boathouse"')
})
