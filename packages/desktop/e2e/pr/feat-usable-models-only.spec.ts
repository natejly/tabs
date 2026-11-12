import { expect, test } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

/** Pickers list only models the owner can use: no disabled rows, no "locked" groups. */
const LOCKED = /Needs an API key|Claude plan \(not ready\)/

async function check(sel: import('@playwright/test').Locator) {
  await expect.poll(() => sel.locator('option').count()).toBeGreaterThan(0)
  expect(await sel.locator('option:disabled').count()).toBe(0)
  const groups = await sel.locator('optgroup').evaluateAll((els) => els.map((e) => e.getAttribute('label') ?? ''))
  expect(groups.filter((g) => LOCKED.test(g))).toEqual([])
}

test('composer and settings model pickers hold only usable models', async ({ page }) => {
  await page.locator('.rail').waitFor()
  await check(page.locator('.composer-model select[aria-label="Model"]').first())
  await openSettingsPage(page, 'models')
  await check(page.getByRole('combobox', { name: 'Default model', exact: true }).first())
})
