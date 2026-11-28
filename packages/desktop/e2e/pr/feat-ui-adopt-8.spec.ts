import { test, expect } from '../fixtures'
import { openSettingsPage } from '../settingsNav'

// Step 8: checkboxes outside the browser, composer and approval-card files are Checkbox (24px hit area, 16px box, 32px row). Screenshots go to qa-shots/ui-adopt-8.
test('Safety: the danger list is Checkbox rows', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await openSettingsPage(page, 'Safety')
  const boxes = page.locator('.settings-page .ui-row input[type=checkbox]')
  await expect.poll(() => boxes.count()).toBeGreaterThan(2)
  const row = page.locator('.settings-page label.ui-row').first()
  expect(await row.evaluate((e) => ({ dir: getComputedStyle(e).flexDirection, h: e.getBoundingClientRect().height }))).toMatchObject({ dir: 'row' })
  const hit = await boxes.first().boundingBox()
  expect(hit!.width).toBeGreaterThanOrEqual(24)
  await page.screenshot({ path: `/Users/natejly/Desktop/personal-agent/qa-shots/ui-adopt-8/${test.info().project.name}-safety.png` })
})
