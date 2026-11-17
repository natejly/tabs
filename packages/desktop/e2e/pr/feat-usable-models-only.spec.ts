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
  await page.locator('.rail-bot, .rail-row[data-id]').first().click() // a chat (the composer) is on screen, whatever the previous spec left open
  // the composer picker is a popover now: routes on the rail, one list of models, nothing locked or disabled
  await page.getByRole('button', { name: /^Model:/ }).first().click()
  const pop = page.getByRole('dialog', { name: 'Choose a model' })
  await expect.poll(() => pop.getByRole('option').count()).toBeGreaterThan(0)
  expect(await pop.locator('[role=option][aria-disabled=true]').count()).toBe(0)
  const routes = await pop.getByRole('group', { name: 'Where the model runs' }).getByRole('button').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''))
  expect(routes.filter((g) => LOCKED.test(g))).toEqual([])
  await page.keyboard.press('Escape')
  await openSettingsPage(page, 'models')
  await check(page.getByRole('combobox', { name: 'Default model', exact: true }).first())
})
