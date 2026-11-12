import { test, expect, boxOf } from './fixtures'
import type { Locator } from '@playwright/test'
import { openSettingsPage } from './settingsNav'

// Regression: ISSUE-002 — `label.row` lost to the global `label:not(.check)` column rule, so the Library auto-save checkbox and the
// Models "Show what the Bot is doing" switch stacked above their text. Found by /qa on 2026-10-21
const sameLine = async (control: Locator, label: Locator) => {
  const c = await boxOf(control)
  const l = await boxOf(label)
  expect(c.y + c.height / 2, 'control is on the first text line of its label, not stacked above it').toBeLessThan(l.y + 30)
  expect(l.height, 'label is one or two lines, not control + text stacked').toBeLessThan(60)
}

// Settings rows are now `.set-row` (label left, switch right, vertically centred); the control must still sit on the label's line.
test('Settings: save long replies sits inline with its text', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Memory') // Save long replies sits with the memory lists
  const row = page.locator('.set-row', { hasText: 'Save long replies as files' })
  await expect(row).toBeVisible()
  await sameLine(row.getByRole('switch'), row.locator('.set-row-label'))
})

test('Models: the live activity switch sits inline with its text', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Models') // Models is visible without Dev mode since #284
  await page.locator('.settings-page .more-toggle[aria-expanded=false]').evaluateAll((els) => els.forEach((e) => (e as HTMLElement).click())) // the live activity line sits under More
  const row = page.locator('.set-row', { hasText: 'Show what the Bot is doing' })
  await expect(row).toBeVisible()
  await sameLine(row.getByRole('switch'), row.locator('.set-row-label'))
})
