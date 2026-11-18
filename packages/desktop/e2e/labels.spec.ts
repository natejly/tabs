import { test, expect, boxOf } from './fixtures'
import type { Locator } from '@playwright/test'
import { openSettingsPage } from './settingsNav'

// Regression: ISSUE-002 — `label.row` lost to the global `label:not(.check)` column rule, so the Library auto-save checkbox and the
// Settings switch rows stacked above their text. Found by /qa on 2026-10-21
const sameLine = async (control: Locator, label: Locator, row: Locator) => {
  const c = await boxOf(control)
  const l = await boxOf(label)
  const r = await boxOf(row)
  // Wide page column: the control sits in the column beside the label, centred on label + hint. Narrow column (the settings container under 560px, the 900px window): rows stack on purpose, the control left-aligned below the label and hint (styles.css @container settings).
  const beside = c.x >= l.x + l.width
  if (!beside) expect(c.y, 'stacked layout: control is under its label, never above it').toBeGreaterThanOrEqual(l.y + l.height - 1)
  expect(c.y + c.height / 2, 'control is vertically inside its row').toBeGreaterThanOrEqual(r.y)
  expect(c.y + c.height / 2, 'control is vertically inside its row').toBeLessThanOrEqual(r.y + r.height)
  expect(l.height, 'label is one or two lines, not control + text stacked').toBeLessThan(60)
  expect(r.height, 'row is a label, a hint and a control, not more').toBeLessThan(beside ? 120 : 160)
}

// Settings rows are now `.set-row` (label left, switch right, vertically centred); the control must still sit on the label's line.
test('Settings: a switch row on Advanced sits inline with its text', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced') // Save long replies was removed (always on); the webhooks switch is the Advanced row with a hint
  const row = page.locator('.set-row', { hasText: 'Let other apps start routines' })
  await expect(row).toBeVisible()
  await sameLine(row.getByRole('switch'), row.locator('.set-row-label'), row)
})

test('Advanced: the Dev mode switch sits inline with its text', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Advanced') // the live activity switch was removed (always on); Dev mode is a switch row with a hint
  const row = page.locator('.set-row', { hasText: 'Dev mode' })
  await expect(row).toBeVisible()
  await sameLine(row.getByRole('switch'), row.locator('.set-row-label'), row)
})
