import { test, expect } from '../fixtures'

test('the side panel shows Context without Tweaker mode, and no Activity tab', async ({ page }) => {
  await page.evaluate(() => (window as unknown as { desktop: { setAdvancedMode(v: boolean): void } }).desktop.setAdvancedMode(false))
  await page.reload()
  await page.locator('.rail').waitFor()
  await page.keyboard.press('ControlOrMeta+k')
  await page.locator('.palette input').fill('Bot 01')
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Show side panel' }).click()
  const pane = page.getByRole('complementary', { name: 'Bot panel' })
  await expect(pane.getByRole('tab', { name: 'Context' })).toBeVisible()
  await expect(pane.getByRole('tab', { name: 'Activity' })).toHaveCount(0)
  await expect(pane.getByRole('tab', { name: 'Subagents' })).toHaveCount(0)
  await expect(pane.getByRole('heading', { name: 'Activity' })).toHaveCount(0)
  await expect(pane.getByRole('heading', { name: 'Background workers' })).toHaveCount(0)
  await pane.getByRole('tab', { name: 'Context' }).click()
  await expect(pane.getByRole('heading', { name: 'Context window' })).toBeVisible()
})
