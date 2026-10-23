import { test, expect, boxOf } from './fixtures'
import type { Locator } from '@playwright/test'

// Regression: ISSUE-002 — `label.row` lost to the global `label:not(.check)` column rule, so the Library auto-save checkbox and the
// Models "Live activity line" switch stacked above their text. Found by /qa on 2026-10-21
const sameLine = async (control: Locator, label: Locator) => {
  const c = await boxOf(control)
  const l = await boxOf(label)
  expect(c.y + c.height / 2, 'control is on the first text line of its label, not stacked above it').toBeLessThan(l.y + 30)
  expect(l.height, 'label is one or two lines, not control + text stacked').toBeLessThan(60)
}

test('Library: the auto-save checkbox sits inline with its text', async ({ page }) => {
  await page.getByRole('button', { name: 'Files', exact: true }).click()
  const label = page.locator('label', { hasText: 'Auto-save long replies' })
  await expect(label).toBeVisible()
  expect(await label.evaluate((e) => getComputedStyle(e).flexDirection)).toBe('row')
  await sameLine(label.locator('input[type=checkbox]'), label)
})

test('Models: the live activity switch sits inline with its text', async ({ page, boot }) => {
  await page.evaluate(() => (window as unknown as { desktop: { setAdvancedMode(on: boolean): Promise<void> } }).desktop.setAdvancedMode(true))
  await boot()
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('tab', { name: 'Models' }).click()
  const label = page.locator('label', { hasText: 'Show what a Bot is doing' })
  await expect(label).toBeVisible()
  expect(await label.evaluate((e) => getComputedStyle(e).flexDirection)).toBe('row')
  await sameLine(label.getByRole('switch'), label)
  await page.evaluate(() => (window as unknown as { desktop: { setAdvancedMode(on: boolean): Promise<void> } }).desktop.setAdvancedMode(false))
})
